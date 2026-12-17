import Foundation
import Observation
import KefKit

public enum MassStatus: Equatable, Sendable {
    /// No address or no token.
    case off
    case checking
    /// Connected; transport goes to this player.
    case ok(playerName: String)
    /// Connected, but no player has the speaker's address.
    case noPlayer
    /// The player picked in Settings is gone.
    case chosenGone
    /// Music Assistant refused the token.
    case auth
    /// The token is a Home Assistant token, not Music Assistant's.
    case haToken
    case unreachable
    /// The keychain could not be read or written.
    case keychain
}

/// Music Assistant as the sender's transport. Over AirPlay the speaker can only `stop`, and the
/// sender never hears of it, so it keeps showing "playing". With Music Assistant set up,
/// play/pause, next and previous on such a stream go to MA's player for the speaker instead.
///
/// MA is asked only when a button is pressed and when the settings change: no polling.
/// Persistence of `url` and `playerID` belongs to the caller; the token lives in `secrets`.
@MainActor
@Observable
public final class MassStore {
    /// `http(s)://host[:port]`, or "" when not set up.
    public var url: String = "" {
        didSet { if url != oldValue { check() } }
    }
    /// The player picked in Settings; "" = matched by the speaker's IP address.
    public var playerID: String = "" {
        didSet { if playerID != oldValue { check() } }
    }
    /// The speaker's address, to match MA's player by IP.
    public var host: String? {
        didSet { if host != oldValue { check() } }
    }

    public private(set) var status: MassStatus = .off {
        didSet { if status != oldValue, status != .checking { log.info("Music Assistant: \(Self.describe(status))") } }
    }
    /// MA's players for the choice in Settings, the one at the speaker's address first.
    public private(set) var players: [MassPlayer] = []
    public private(set) var hasToken = false
    /// MA's player for the speaker as of the last request, or nil.
    public private(set) var lastPlayer: MassPlayer?
    /// What that player plays or last played.
    public var media: MassMedia? { lastPlayer?.media }

    @ObservationIgnored private var token = ""
    @ObservationIgnored private let api: MassAPI
    @ObservationIgnored private let secrets: SecretStore
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let log: ActivityLog

    public init(api: MassAPI = MassClient(), secrets: SecretStore, log: ActivityLog = .shared) {
        self.api = api
        self.secrets = secrets
        self.log = log
    }

    static func describe(_ status: MassStatus) -> String {
        switch status {
        case .off: return "off"
        case .checking: return "checking"
        case .ok(let name): return "ok, player \"\(name)\""
        case .noPlayer: return "no player has the speaker's address"
        case .chosenGone: return "the chosen player is gone"
        case .auth: return "the token was refused"
        case .haToken: return "the token is a Home Assistant token"
        case .unreachable: return "unreachable"
        case .keychain: return "keychain not available"
        }
    }

    public var isConfigured: Bool { !url.isEmpty && hasToken }

    /// Reads the token from the keychain. Call once the address is known, so a Mac that
    /// never set up Music Assistant is not asked for keychain access.
    public func loadToken() {
        do {
            token = String((try secrets.read() ?? "").prefix(4096))
            hasToken = !token.isEmpty
            check()
        } catch {
            log.error("could not read the Music Assistant token from the keychain: \(error)")
            status = .keychain
        }
    }

    /// Saves the token, or removes it when `value` is empty. False when the keychain refused.
    @discardableResult
    public func setToken(_ value: String) -> Bool {
        let trimmed = String(value.trimmingCharacters(in: .whitespacesAndNewlines).prefix(4096))
        do {
            if trimmed.isEmpty { try secrets.delete() } else { try secrets.write(trimmed) }
        } catch {
            log.error("could not \(trimmed.isEmpty ? "remove" : "save") the Music Assistant token in the keychain: \(error)")
            status = .keychain
            return false
        }
        log.info("Music Assistant token \(trimmed.isEmpty ? "removed from" : "saved in") the keychain")
        token = trimmed
        hasToken = !trimmed.isEmpty
        check()
        return true
    }

    /// Refreshes `status` and `players`.
    public func check() {
        guard isConfigured else {
            status = .off
            players = []
            lastPlayer = nil
            return
        }
        if (host ?? "").isEmpty, playerID.isEmpty {
            status = .noPlayer
            return
        }
        status = .checking
        let mine = nextGeneration()
        Task { _ = await find(generation: mine) }
    }

    /// MA's player for this speaker, or nil. Keeps `status` up to date; only the newest
    /// request sets it.
    public func find() async -> MassPlayer? {
        await find(generation: nextGeneration())
    }

    /// Numbered when the request starts, not when its task runs, so an older request can
    /// never pass for the newest one.
    private func nextGeneration() -> Int {
        generation += 1
        return generation
    }

    private func find(generation mine: Int) async -> MassPlayer? {
        guard isConfigured else { return nil }
        let host = host
        let playerID = playerID
        do {
            let json = try await api.command("players/all", args: [:], url: url, token: token)
            var player = MassRules.pickPlayer(json, host: host, chosenID: playerID)
            var queueNote = ""
            if let found = player {
                // Transport goes to the queue. MA reports a pause on an AirPlay player as
                // `idle`, for the player and the queue (docs/api/senders.md M1).
                let queue = try? await api.command("player_queues/get_active_queue",
                                                   args: ["player_id": .string(found.id)], url: url, token: token)
                if let queue, let queueID = queue["queue_id"].stringValue, let state = queue["state"].stringValue {
                    player?.queueID = String(queueID.prefix(200))
                    player?.state = String(state.prefix(20))
                    player?.hasQueueItem = queue["current_item"]["name"].stringValue != nil
                    queueNote = ", queue \(queueID.prefix(60)) \(state) · \(queue["current_item"]["name"].stringValue ?? "(no item)")"
                } else {
                    queueNote = ", no active queue"
                }
            }
            log.info("Music Assistant players: \(MassRules.describeCandidates(json, host: host, chosenID: playerID))"
                     + " -> \(player.map { "\($0.name) (\($0.state))" } ?? "none")\(queueNote)")
            if mine == generation {
                players = MassRules.playerOptions(json, host: host)
                lastPlayer = player
                if let player {
                    status = .ok(playerName: player.name)
                } else {
                    status = playerID.isEmpty ? .noPlayer : .chosenGone
                }
            }
            return player
        } catch MassError.http(let code) where code == 401 || code == 403 {
            log.warn("Music Assistant players/all failed: HTTP \(code)")
            if mine == generation { status = MassRules.isHomeAssistantToken(token) ? .haToken : .auth }
            return nil
        } catch {
            log.warn("Music Assistant players/all failed: \(error)")
            if mine == generation { status = .unreachable }
            return nil
        }
    }

    /// Sends `command` to MA's player when it is the one playing to the speaker over a
    /// stream the speaker cannot pause. True when Music Assistant took it; false means the
    /// caller should fall back to the speaker. `resumesIdle`: the caller holds a track MA
    /// paused, so an `idle` queue that still has its item takes the command too.
    public func send(_ command: MassCommand, source: PhysicalSource, nowPlaying: NowPlaying,
                     resumesIdle: Bool = false) async -> Bool {
        guard isConfigured, MassRules.isSenderStream(source: source, nowPlaying: nowPlaying) else { return false }
        guard let player = await find() else {
            log.info("\(command.rawValue): no Music Assistant player for this speaker (\(Self.describe(status))) -> the speaker")
            return false
        }
        guard MassRules.senderTakesTransport(source: source, nowPlaying: nowPlaying, senderState: player.state,
                                             resumesIdle: resumesIdle && player.hasQueueItem) else {
            log.info("\(command.rawValue): Music Assistant isn't playing to this speaker"
                     + " (player state: \(player.state)) -> the speaker")
            return false
        }
        log.info("\(command.rawValue) -> Music Assistant (\(player.name), \(player.state)"
                 + (player.queueID != nil ? ", queue)" : ", player)"))
        do {
            if let queueID = player.queueID {
                _ = try await api.command("player_queues/\(command.rawValue)", args: ["queue_id": .string(queueID)],
                                          url: url, token: token)
            } else {
                _ = try await api.command("players/cmd/\(command.rawValue)", args: ["player_id": .string(player.id)],
                                          url: url, token: token)
            }
            log.info("  -> ok")
            return true
        } catch {
            log.error("Music Assistant \(command.rawValue) failed: \(error)")
            return false
        }
    }

    /// Seeks MA's player to `ms` from the track's start, while it plays. True when MA took it.
    /// The position moves at once; after a seek MA restarts the stream and, asked at once, may
    /// still give the old position, so it is asked again after `refreshAfter` (as the Omarchy
    /// plugin does).
    public func seek(toMs ms: Int, refreshAfter: Duration? = .seconds(2.5)) async -> Bool {
        guard isConfigured, let player = lastPlayer, player.state == "playing" else { return false }
        let seconds = max(ms, 0) / 1000
        log.info("seek \(seconds) s -> Music Assistant (\(player.name))")
        do {
            _ = try await api.command("players/cmd/seek",
                                      args: ["player_id": .string(player.id), "position": .number(Double(seconds))],
                                      url: url, token: token)
        } catch {
            log.error("Music Assistant seek failed: \(error)")
            return false
        }
        if lastPlayer?.id == player.id, lastPlayer?.media != nil {
            lastPlayer?.media?.elapsedMs = max(ms, 0)
            lastPlayer?.media?.elapsedAt = Date()
        }
        if let refreshAfter {
            Task { [weak self] in
                try? await Task.sleep(for: refreshAfter)
                _ = await self?.find()
            }
        }
        return true
    }

    /// Whether the transport row should offer all three buttons: MA is set up and the speaker
    /// plays a stream it cannot pause itself. The press then asks MA, and falls back to the
    /// speaker when MA isn't the one playing.
    public func offersTransport(source: PhysicalSource, nowPlaying: NowPlaying) -> Bool {
        isConfigured && MassRules.isSenderStream(source: source, nowPlaying: nowPlaying)
    }

    /// Forgets the token (in the keychain too) and the settings.
    public func reset() {
        try? secrets.delete()
        token = ""
        hasToken = false
        url = ""
        playerID = ""
        status = .off
        players = []
        lastPlayer = nil
    }
}
