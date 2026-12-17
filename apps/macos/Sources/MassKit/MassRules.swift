import Foundation
import KefKit

/// One of Music Assistant's players, as the settings and the transport need it.
public struct MassPlayer: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    /// playing, paused, idle, …: the state of the player's active queue when it has one,
    /// else the player's own `playback_state`. After a pause on an AirPlay player, MA reports
    /// the player as idle (observed 2026-12-14), so the player's own state cannot be trusted.
    public var state: String
    /// True when the player is at the speaker's address.
    public var matches: Bool
    /// The player's active queue, when MA has one: transport goes to the queue then.
    public var queueID: String?

    public init(id: String, name: String, state: String, matches: Bool = false, queueID: String? = nil) {
        self.id = id
        self.name = name
        self.state = state
        self.matches = matches
        self.queueID = queueID
    }

    public var isPlayingOrPaused: Bool { state == "playing" || state == "paused" }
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
        return MassPlayer(id: String(id.prefix(200)), name: String(name.prefix(80)), state: state(player))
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
    public static func senderTakesTransport(source: PhysicalSource, nowPlaying: NowPlaying, senderState: String) -> Bool {
        isSenderStream(source: source, nowPlaying: nowPlaying) && (senderState == "playing" || senderState == "paused")
    }
}
