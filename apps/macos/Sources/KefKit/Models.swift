import Foundation

/// API paths used by the app. Observed on LSX II LT firmware 2.1.86.
public enum KefPath {
    public static let volume = "player:volume"
    public static let mute = "settings:/mediaPlayer/mute"
    public static let maximumVolume = "settings:/kef/host/maximumVolume"
    public static let volumeStep = "settings:/kef/host/volumeStep"
    public static let physicalSource = "settings:/kef/play/physicalSource"
    public static let speakerStatus = "settings:/kef/host/speakerStatus"
    public static let deviceName = "settings:/deviceName"
    public static let modelName = "settings:/kef/host/modelName"
    public static let playerData = "player:player/data"
    public static let playTime = "player:player/data/playTime"
    public static let playerControl = "player:player/control"
    public static let networkInfo = "network:info"
}

/// Raw string wrapper, never an exhaustive enum. Observed on the LSX II LT (2026-09-11, event
/// queue): `wifi`, `bluetooth`, `tv`, `optical`, `usb`. `standby` is written by the app and
/// echoed; `optic`, `coaxial`, `analog` come from pykefcontrol for other models.
public struct PhysicalSource: Equatable, Sendable {
    public let raw: String

    public init(raw: String) { self.raw = raw }

    public static let unknown = PhysicalSource(raw: "unknown")

    /// The inputs a user can switch to, in the order the widget shows them. These are the
    /// five values the LSX II LT itself reported (event queue, 2026-09-11); writing each of
    /// them back was verified on 2026-09-15. `coaxial` and `aux` exist on other models but
    /// have not been seen from a speaker, so they only appear when a speaker reports one.
    public static let selectable: [PhysicalSource] = ["wifi", "bluetooth", "tv", "optical", "usb"].map(PhysicalSource.init(raw:))

    /// A real input, as opposed to `standby` or a value the app does not recognise.
    public var isSelectable: Bool { kind != .standby && kind != .unknown }

    /// Normalised input, the one place that knows the raw spellings.
    public enum Kind: Equatable, Sendable {
        case network, bluetooth, tv, optical, coaxial, aux, usb, standby, unknown
    }

    public var kind: Kind {
        switch raw {
        case "wifi": return .network
        case "bluetooth": return .bluetooth
        case "tv": return .tv
        // pykefcontrol lists `optic`; the LSX II LT sends `optical` (captured 2026-09-11).
        case "optic", "optical": return .optical
        case "coaxial": return .coaxial
        case "analog", "aux": return .aux
        case "usb": return .usb
        case "standby": return .standby
        default: return .unknown
        }
    }

    public var displayName: String {
        switch kind {
        // `wifi` is the speaker's name for every network input, Ethernet included;
        // the medium itself comes from `NetworkMedium` (network:info).
        case .network: return "Network"
        case .bluetooth: return "Bluetooth"
        case .tv: return "HDMI"
        case .optical: return "Optical"
        case .coaxial: return "Coaxial"
        case .aux: return "Aux"
        case .usb: return "USB"
        case .standby: return "Standby"
        case .unknown: return raw
        }
    }
}

/// Which interface carries the speaker's LAN connection, read from `network:info`.
public enum NetworkMedium: Equatable, Sendable {
    case ethernet
    case wifi
    case unknown

    public var displayName: String {
        switch self {
        case .ethernet: return "Ethernet"
        case .wifi: return "Wi-Fi"
        case .unknown: return "Network"
        }
    }

    /// Observed 2026-09-11 (firmware 2.1.86, cable plugged in): `networkInfo.wired.state`
    /// is `up` and `networkInfo.wireless.state` is `down`. Both up at once has not been
    /// observed; wired is assumed to carry the traffic in that case.
    public init(networkInfo: JSONValue) {
        let info = networkInfo["networkInfo"]
        if info["wired"]["state"].stringValue == "up" {
            self = .ethernet
        } else if info["wireless"]["state"].stringValue == "up" {
            self = .wifi
        } else {
            self = .unknown
        }
    }
}

/// Optional floor and ceiling for slider interaction. Either side may be off (nil).
/// The slider itself keeps the speaker's full range; only dragging is clamped.
public struct VolumeLimits: Equatable, Sendable {
    public var min: Int?
    public var max: Int?

    public static let none = VolumeLimits(min: nil, max: nil)

    public init(min: Int? = nil, max: Int? = nil) {
        self.min = min
        self.max = max
    }

    public var isActive: Bool { min != nil || max != nil }

    /// The allowed span inside the speaker's `0...hardMax`, with min never above max.
    public func range(hardMax: Int) -> ClosedRange<Int> {
        let lower = Swift.max(0, Swift.min(min ?? 0, hardMax))
        let upper = Swift.max(lower, Swift.min(max ?? hardMax, hardMax))
        return lower...upper
    }

    public func clamp(_ value: Int, hardMax: Int) -> Int {
        let allowed = range(hardMax: hardMax)
        return Swift.min(Swift.max(value, allowed.lowerBound), allowed.upperBound)
    }
}

public enum SpeakerStatus: Equatable, Sendable {
    case powerOn
    case standby
    case unknown(String)

    public init(raw: String?) {
        switch raw {
        case "powerOn": self = .powerOn
        case "standby": self = .standby
        default: self = .unknown(raw ?? "")
        }
    }
}

public enum PlaybackState: Equatable, Sendable {
    case playing
    case paused
    case stopped
    case unknown(String)

    public init(raw: String?) {
        switch raw {
        case "playing": self = .playing
        case "paused": self = .paused
        case "stopped": self = .stopped
        default: self = .unknown(raw ?? "")
        }
    }
}

public struct Controls: Equatable, Sendable {
    public var pause: Bool
    public var next: Bool
    public var previous: Bool

    public init(pause: Bool, next: Bool, previous: Bool) {
        self.pause = pause
        self.next = next
        self.previous = previous
    }
}

public struct NowPlaying: Equatable, Sendable {
    public var state: PlaybackState
    public var title: String?
    public var artist: String?
    public var album: String?
    public var coverURL: URL?
    public var durationMs: Int
    public var serviceName: String?
    public var serviceNameOverride: String?
    public var serviceID: String?
    /// "kef:/playlogic" for the speaker's own inputs (USB, optical, HDMI…), observed 2026-09-11.
    public var playLogicPath: String?
    public var controls: Controls?

    public init(state: PlaybackState = .unknown(""), title: String? = nil, artist: String? = nil,
                album: String? = nil, coverURL: URL? = nil, durationMs: Int = 0,
                serviceName: String? = nil, serviceNameOverride: String? = nil,
                serviceID: String? = nil, playLogicPath: String? = nil, controls: Controls? = nil) {
        self.state = state
        self.title = title
        self.artist = artist
        self.album = album
        self.coverURL = coverURL
        self.durationMs = durationMs
        self.serviceName = serviceName
        self.serviceNameOverride = serviceNameOverride
        self.serviceID = serviceID
        self.playLogicPath = playLogicPath
        self.controls = controls
    }

    public static let empty = NowPlaying()

    /// Title fallback rule from the spec: title → serviceNameOverride → serviceName → source name.
    /// title → serviceNameOverride → serviceName → the input name while it plays, else "Nothing playing".
    /// A wired or Bluetooth input of the speaker itself: no track metadata, no transport.
    public var isPhysicalInput: Bool { playLogicPath == "kef:/playlogic" }

    public func headline(source: PhysicalSource) -> String {
        if isPhysicalInput { return "\(source.displayName) input" }
        if let known = title ?? serviceNameOverride ?? serviceName { return known }
        return state == .playing ? source.displayName : "Nothing playing"
    }
}

/// Which transport buttons the widget may offer. Mirrors the KEF Connect app:
/// over AirPlay only pause works, and once paused the stream has to be resumed
/// at its source (Roon or the Apple device), not at the speaker.
public struct TransportAvailability: Equatable, Sendable {
    public var previous: Bool
    public var next: Bool
    public var playPause: Bool
    /// Shown under the transport row when playback must be resumed elsewhere.
    public var hint: String?

    public init(previous: Bool, next: Bool, playPause: Bool, hint: String? = nil) {
        self.previous = previous
        self.next = next
        self.playPause = playPause
        self.hint = hint
    }

    public static let none = TransportAvailability(previous: false, next: false, playPause: false)
}

extension NowPlaying {
    public var transport: TransportAvailability {
        if let controls {
            return TransportAvailability(previous: controls.previous, next: controls.next, playPause: controls.pause)
        }
        if serviceID == "airplay" {
            let playing = state == .playing
            return TransportAvailability(previous: false, next: false, playPause: playing,
                                         hint: playing ? nil : "Paused. Resume from the AirPlay source.")
        }
        return .none
    }
}
