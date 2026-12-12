import Foundation
import KefKit

/// A registered Roon Core: identity from `registry:1/info`, address from the endpoint.
public struct RoonCore: Equatable, Sendable {
    public var id: String
    public var name: String
    public var version: String
    public var httpBase: URL

    public init(id: String, name: String, version: String, httpBase: URL) {
        self.id = id
        self.name = name
        self.version = version
        self.httpBase = httpBase
    }

    /// Cover art over plain HTTP (verified 2026-09-15: `200 image/jpeg`).
    public func imageURL(key: String) -> URL {
        httpBase.appendingPathComponent("api/image/\(key)")
            .appending(queryItems: [
                URLQueryItem(name: "scale", value: "fit"),
                URLQueryItem(name: "width", value: "300"),
                URLQueryItem(name: "height", value: "300"),
            ])
    }
}

public enum RoonZoneState: Equatable, Sendable {
    case playing
    case paused
    case loading
    case stopped
    case unknown(String)

    public init(raw: String?) {
        switch raw {
        case "playing": self = .playing
        case "paused": self = .paused
        case "loading": self = .loading
        case "stopped": self = .stopped
        default: self = .unknown(raw ?? "")
        }
    }

    /// Playing or about to play: Roon holds the speaker.
    public var isActive: Bool { self == .playing || self == .loading }
}

public struct RoonNowPlaying: Equatable, Sendable {
    public var title: String?
    public var artist: String?
    public var album: String?
    public var imageKey: String?
    public var lengthSeconds: Int?
    public var seekPositionSeconds: Int?

    public init(title: String? = nil, artist: String? = nil, album: String? = nil, imageKey: String? = nil,
                lengthSeconds: Int? = nil, seekPositionSeconds: Int? = nil) {
        self.title = title
        self.artist = artist
        self.album = album
        self.imageKey = imageKey
        self.lengthSeconds = lengthSeconds
        self.seekPositionSeconds = seekPositionSeconds
    }

    /// `three_line` is title / artist / album (observed 2026-09-15). Every field optional.
    public init(json: JSONValue) {
        let lines = json["three_line"]
        title = lines["line1"].stringValue ?? json["one_line"]["line1"].stringValue
        artist = lines["line2"].stringValue
        album = lines["line3"].stringValue
        imageKey = json["image_key"].stringValue
        lengthSeconds = json["length"].intValue
        seekPositionSeconds = json["seek_position"].intValue
    }
}

public struct RoonZone: Equatable, Sendable, Identifiable {
    public var id: String
    public var displayName: String
    public var state: RoonZoneState
    public var isPlayAllowed: Bool
    public var isPauseAllowed: Bool
    public var isNextAllowed: Bool
    public var isPreviousAllowed: Bool
    public var isSeekAllowed: Bool
    public var nowPlaying: RoonNowPlaying?

    public init(id: String, displayName: String, state: RoonZoneState, isPlayAllowed: Bool = false,
                isPauseAllowed: Bool = false, isNextAllowed: Bool = false, isPreviousAllowed: Bool = false,
                isSeekAllowed: Bool = false, nowPlaying: RoonNowPlaying? = nil) {
        self.id = id
        self.displayName = displayName
        self.state = state
        self.isPlayAllowed = isPlayAllowed
        self.isPauseAllowed = isPauseAllowed
        self.isNextAllowed = isNextAllowed
        self.isPreviousAllowed = isPreviousAllowed
        self.isSeekAllowed = isSeekAllowed
        self.nowPlaying = nowPlaying
    }

    /// nil without a `zone_id`; everything else defaults.
    public init?(json: JSONValue) {
        guard let id = json["zone_id"].stringValue else { return nil }
        self.id = id
        displayName = json["display_name"].stringValue ?? id
        state = RoonZoneState(raw: json["state"].stringValue)
        isPlayAllowed = json["is_play_allowed"].boolValue ?? false
        isPauseAllowed = json["is_pause_allowed"].boolValue ?? false
        isNextAllowed = json["is_next_allowed"].boolValue ?? false
        isPreviousAllowed = json["is_previous_allowed"].boolValue ?? false
        isSeekAllowed = json["is_seek_allowed"].boolValue ?? false
        nowPlaying = json["now_playing"].isNull ? nil : RoonNowPlaying(json: json["now_playing"])
    }

    public var isActive: Bool { state.isActive }

    public var elapsedMs: Int { (nowPlaying?.seekPositionSeconds ?? 0) * 1000 }

    /// The zone in the app's shared now-playing shape. `loading` counts as playing so the
    /// widget shows a pause button while Roon buffers.
    public func nowPlaying(core: RoonCore?) -> NowPlaying {
        let playback: PlaybackState
        switch state {
        case .playing, .loading: playback = .playing
        case .paused: playback = .paused
        case .stopped: playback = .stopped
        case .unknown(let raw): playback = .unknown(raw)
        }
        let cover = nowPlaying?.imageKey.flatMap { key in core?.imageURL(key: key) }
        return NowPlaying(state: playback, title: nowPlaying?.title, artist: nowPlaying?.artist,
                          album: nowPlaying?.album, coverURL: cover,
                          durationMs: (nowPlaying?.lengthSeconds ?? 0) * 1000,
                          serviceName: "Roon", serviceID: "roon",
                          controls: Controls(pause: isPauseAllowed || isPlayAllowed,
                                             next: isNextAllowed, previous: isPreviousAllowed))
    }
}

/// The zones of one Core, kept current from `subscribe_zones` messages.
public struct RoonZoneList: Equatable, Sendable {
    public var byID: [String: RoonZone]

    public init(zones: [RoonZone] = []) {
        byID = Dictionary(zones.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    }

    /// The `Subscribed` body: `{zones: [Zone]}`.
    public init(subscribed: JSONValue) {
        self.init(zones: Self.zones(in: subscribed["zones"]))
    }

    /// A `Changed` body: any of `zones_added`, `zones_changed`, `zones_removed`,
    /// `zones_seek_changed`. Seek updates only touch the position (and are ignored for
    /// zones we do not know, as the reference client does).
    public mutating func apply(changed: JSONValue) {
        if case .array(let removed) = changed["zones_removed"] {
            for id in removed.compactMap(\.stringValue) { byID[id] = nil }
        }
        for zone in Self.zones(in: changed["zones_added"]) + Self.zones(in: changed["zones_changed"]) {
            byID[zone.id] = zone
        }
        if case .array(let seeks) = changed["zones_seek_changed"] {
            for seek in seeks {
                guard let id = seek["zone_id"].stringValue, var zone = byID[id], zone.nowPlaying != nil else { continue }
                zone.nowPlaying?.seekPositionSeconds = seek["seek_position"].intValue
                byID[id] = zone
            }
        }
    }

    public var sorted: [RoonZone] {
        byID.values.sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
    }

    private static func zones(in json: JSONValue) -> [RoonZone] {
        guard case .array(let items) = json else { return [] }
        return items.compactMap(RoonZone.init(json:))
    }
}
