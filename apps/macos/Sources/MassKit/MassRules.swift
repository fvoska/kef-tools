import Foundation
import KefKit

/// One of Music Assistant's players, as the settings and the transport need it.
public struct MassPlayer: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    /// playing, paused, idle, …: the state of the player's active queue when it has one,
    /// else the player's own `playback_state`. After a pause on an AirPlay player, MA reports
    /// both the player and its queue as idle (docs/api/senders.md M1): idle can mean paused.
    public var state: String
    /// True when the player is at the speaker's address.
    public var matches: Bool
    /// The player's active queue, when MA has one: transport goes to the queue then.
    public var queueID: String?
    /// The active queue has a current item: an `idle` queue then can resume (it keeps the item
    /// after a pause, docs/api/senders.md M1).
    public var hasQueueItem: Bool
    /// What the player plays or last played (its `current_media`).
    public var media: MassMedia?

    public init(id: String, name: String, state: String, matches: Bool = false, queueID: String? = nil,
                hasQueueItem: Bool = false, media: MassMedia? = nil) {
        self.id = id
        self.name = name
        self.state = state
        self.matches = matches
        self.queueID = queueID
        self.hasQueueItem = hasQueueItem
        self.media = media
    }

    public var isPlayingOrPaused: Bool { state == "playing" || state == "paused" }
}

/// What an MA player plays or last played, from its `current_media`.
public struct MassMedia: Equatable, Sendable {
    public var title: String
    public var artist: String?
    public var album: String?
    /// MA's image proxy (`http://<ma>:8095/imageproxy/…`); it needs no token.
    public var imageURL: URL?
    /// 0 when MA does not know.
    public var durationMs: Int
    /// How far into the track, from its start (`current_media.elapsed_time`), as of `elapsedAt`
    /// (`elapsed_time_last_updated`, MA's clock). MA keeps both while the player is idle.
    public var elapsedMs: Int?
    public var elapsedAt: Date?

    public init(title: String, artist: String? = nil, album: String? = nil, imageURL: URL? = nil,
                durationMs: Int = 0, elapsedMs: Int? = nil, elapsedAt: Date? = nil) {
        self.title = title
        self.artist = artist
        self.album = album
        self.imageURL = imageURL
        self.durationMs = durationMs
        self.elapsedMs = elapsedMs
        self.elapsedAt = elapsedAt
    }
}

/// Transport commands Music Assistant takes at `player_queues/<command>` (with `queue_id`)
/// and at `players/cmd/<command>` (with `player_id`).
public enum MassCommand: String, Sendable {
    case playPause = "play_pause"
    case next
    case previous
}

/// Pure rules, ported from the Omarchy plugin's `Model.js` (keep the two in step).
///
/// The speaker can only `stop` an AirPlay stream, which the sender never hears of. Music
/// Assistant can pause it where it starts.
public enum MassRules {
    /// `http(s)://host[:port]`, nothing else: no path, credentials or query.
    public static func isValidURL(_ string: String) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: #"^https?://([A-Za-z0-9.-]{1,253})(:(\d{1,5}))?$"#) else {
            return false
        }
        let range = NSRange(string.startIndex..., in: string)
        guard let match = regex.firstMatch(in: string, range: range) else { return false }
        guard let portRange = Range(match.range(at: 3), in: string) else { return true }
        guard let port = Int(string[portRange]) else { return false }
        return port > 0 && port < 65536
    }

    /// Trimmed, without trailing slashes.
    public static func normalizedURL(_ string: String) -> String {
        var url = string.trimmingCharacters(in: .whitespacesAndNewlines)
        while url.hasSuffix("/") { url.removeLast() }
        return url
    }

    static func playerIP(_ player: JSONValue) -> String {
        let info = player["device_info"]
        return info["identifiers"]["ip_address"].stringValue ?? info["ip_address"].stringValue ?? ""
    }

    private static func isUsable(_ player: JSONValue) -> Bool {
        player["player_id"].stringValue != nil && player["available"].boolValue != false
            && player["enabled"].boolValue != false
    }

    private static func state(_ player: JSONValue) -> String {
        String((player["playback_state"].stringValue ?? player["state"].stringValue ?? "idle").prefix(20))
    }

    static func summary(_ player: JSONValue) -> MassPlayer {
        let id = player["player_id"].stringValue ?? ""
        let name = player["display_name"].stringValue ?? player["name"].stringValue ?? id
        return MassPlayer(id: String(id.prefix(200)), name: String(name.prefix(80)), state: state(player),
                          media: media(player))
    }

    /// The player's `current_media`, or nil when it has no title. The image URL only when it
    /// is http(s).
    public static func media(_ player: JSONValue) -> MassMedia? {
        let media = player["current_media"]
        func text(_ key: String) -> String? {
            guard let value = media[key].stringValue, !value.isEmpty else { return nil }
            return String(value.prefix(300))
        }
        guard let title = text("title") else { return nil }
        let image = media["image_url"].stringValue.flatMap { $0.count <= 2000 ? URL(string: $0) : nil }
        let safe = image.flatMap { ["http", "https"].contains($0.scheme?.lowercased() ?? "") ? $0 : nil }
        // current_media's elapsed time counts from the track's start. The player's own counts
        // from the AirPlay stream's, which MA restarts on a resume or a seek, so it is not used.
        let seconds = { (key: String) -> Double? in media[key].doubleValue.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil } }
        let duration = seconds("duration").map { Int(($0 * 1000).rounded()) } ?? 0
        return MassMedia(title: title, artist: text("artist"), album: text("album"), imageURL: safe,
                         durationMs: min(duration, 24 * 3_600_000),
                         elapsedMs: seconds("elapsed_time").map { Int(($0 * 1000).rounded()) },
                         elapsedAt: seconds("elapsed_time_last_updated").map { Date(timeIntervalSince1970: $0) })
    }

    /// Where MA's player is in `media` at `now`, in ms; nil when MA gives no elapsed time.
    /// Runs on from `elapsedAt` only while `state` is "playing", and only for a stamp from
    /// 0–10 minutes ago: anything else is another clock, and the stamp is taken as `now`.
    public static func positionMs(_ media: MassMedia, state: String, now: Date) -> Int? {
        guard var ms = media.elapsedMs else { return nil }
        if state == "playing", let at = media.elapsedAt {
            let run = now.timeIntervalSince(at)
            if run >= 0, run <= 600 { ms += Int((run * 1000).rounded()) }
        }
        return media.durationMs > 0 ? min(ms, media.durationMs) : ms
    }

    /// The speaker has no real metadata: nothing, or only a title, which over AirPlay is then
    /// the sending program's name (MA's "cliairplay", docs/api/senders.md S4).
    public static func isPlaceholder(_ nowPlaying: NowPlaying) -> Bool {
        let blank = { (s: String?) in (s ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
        return blank(nowPlaying.title) || (blank(nowPlaying.artist) && blank(nowPlaying.album))
    }

    /// The speaker's track with what MA knows added, for the card. Over MA's AirPlay stream the
    /// speaker often has no cover: MA's is used when the titles are the same. While MA plays
    /// (`senderPlaying`) and the speaker has only a placeholder, MA's track replaces it.
    public static func fill(_ nowPlaying: NowPlaying, with media: MassMedia?, senderPlaying: Bool) -> NowPlaying {
        guard let media else { return nowPlaying }
        var filled = nowPlaying
        if isPlaceholder(nowPlaying) {
            guard senderPlaying else { return nowPlaying }
            filled.title = media.title
            filled.artist = media.artist
            filled.album = media.album
        } else {
            let same = { (s: String?) in (s ?? "").trimmingCharacters(in: .whitespaces).lowercased() }
            guard same(nowPlaying.title) == same(media.title) else { return nowPlaying }
        }
        if filled.coverURL == nil { filled.coverURL = media.imageURL }
        return filled
    }

    /// The player that is the speaker at `host`, matched by IP address. Several can match
    /// (one per protocol, plus MA's merged player); a playing one wins, then a paused one,
    /// then the merged (non-protocol) player.
    public static func matchPlayer(_ players: JSONValue, host: String?) -> MassPlayer? {
        guard case .array(let list) = players, let host, !host.isEmpty else { return nil }
        var best: JSONValue?
        var bestRank = -1
        for player in list where isUsable(player) && playerIP(player) == host {
            let state = state(player)
            let rank = (state == "playing" ? 4 : state == "paused" ? 2 : 0)
                + (player["type"].stringValue == "protocol" ? 0 : 1)
            if rank > bestRank {
                best = player
                bestRank = rank
            }
        }
        return best.map(summary)
    }

    /// The players to offer in Settings: MA's own players (not the per-protocol ones it
    /// merges into them), available and not hidden; the one at the speaker's address first,
    /// then by name. At most 100.
    public static func playerOptions(_ players: JSONValue, host: String?) -> [MassPlayer] {
        guard case .array(let list) = players else { return [] }
        var options: [MassPlayer] = []
        for player in list where isUsable(player) {
            if player["hide_in_ui"].boolValue == true || player["type"].stringValue == "protocol" { continue }
            var option = summary(player)
            option.matches = !(host ?? "").isEmpty && playerIP(player) == host
            options.append(option)
        }
        options.sort {
            if $0.matches != $1.matches { return $0.matches }
            return $0.name.localizedCompare($1.name) == .orderedAscending
        }
        return Array(options.prefix(100))
    }

    /// The player transport goes to: the one picked in Settings, else the match by IP.
    /// A picked player that is gone or unavailable gives nil.
    public static func pickPlayer(_ players: JSONValue, host: String?, chosenID: String?) -> MassPlayer? {
        guard let chosenID, !chosenID.isEmpty else { return matchPlayer(players, host: host) }
        guard case .array(let list) = players else { return nil }
        for player in list where player["player_id"].stringValue == chosenID && player["available"].boolValue != false {
            return summary(player)
        }
        return nil
    }

    /// For the log: each player at the speaker's address (and the picked one), as
    /// `id [type] playback_state/state`. Shows what MA reports, not what the app made of it.
    public static func describeCandidates(_ players: JSONValue, host: String?, chosenID: String?) -> String {
        guard case .array(let list) = players else { return "(no player list)" }
        let lines = list.compactMap { player -> String? in
            guard let id = player["player_id"].stringValue else { return nil }
            let atHost = !(host ?? "").isEmpty && playerIP(player) == host
            guard atHost || id == chosenID else { return nil }
            let type = player["type"].stringValue ?? "?"
            let playback = player["playback_state"].stringValue ?? "-"
            let state = player["state"].stringValue ?? "-"
            let available = player["available"].boolValue == false ? " unavailable" : ""
            return "\(String(id.prefix(60))) [\(type)] \(playback)/\(state)\(available)"
        }
        return lines.isEmpty ? "(none at the speaker's address)" : lines.joined(separator: "; ")
    }

    /// A Home Assistant long-lived token pasted by mistake: a JWT whose claims are only
    /// iss/iat/exp. Music Assistant's own tokens also carry sub, jti, username…
    public static func isHomeAssistantToken(_ token: String) -> Bool {
        let parts = token.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return false }
        var base64 = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        guard let data = Data(base64Encoded: base64),
              let claims = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return claims.keys.sorted() == ["exp", "iat", "iss"]
    }

    /// The speaker plays a network stream that has no controls of its own (AirPlay; Cast
    /// lists its controls and passes them on to the sender). Only then can the sender's
    /// transport replace the speaker's `stop`.
    public static func isSenderStream(source: PhysicalSource, nowPlaying: NowPlaying) -> Bool {
        source.kind == .network && !nowPlaying.isPhysicalInput && nowPlaying.controls == nil
    }

    /// Whether a transport command goes to Music Assistant instead of the speaker: a sender
    /// stream (see `isSenderStream`) while MA's player for the speaker plays or is paused.
    /// `resumesIdle`: the caller holds a track MA paused. MA reports that pause as `idle`
    /// (docs/api/senders.md M1), and an idle queue resumes on play_pause (M6).
    public static func senderTakesTransport(source: PhysicalSource, nowPlaying: NowPlaying, senderState: String,
                                            resumesIdle: Bool = false) -> Bool {
        guard isSenderStream(source: source, nowPlaying: nowPlaying) else { return false }
        return senderState == "playing" || senderState == "paused" || (resumesIdle && senderState == "idle")
    }
}
