import Foundation
import KefKit

public enum PlaybackSource: Equatable, Sendable {
    case kef
    case roon
}

/// What the speaker itself reports, as `SpeakerStore` presents it.
public struct KefPlayback: Equatable, Sendable {
    public var nowPlaying: NowPlaying
    public var elapsedMs: Int
    public var headline: String
    public var sourceLine: String

    public init(nowPlaying: NowPlaying, elapsedMs: Int, headline: String, sourceLine: String) {
        self.nowPlaying = nowPlaying
        self.elapsedMs = elapsedMs
        self.headline = headline
        self.sourceLine = sourceLine
    }
}

/// Everything the now-playing block and the transport row need, from whichever source won.
public struct PlaybackSnapshot: Equatable, Sendable {
    public var source: PlaybackSource
    public var nowPlaying: NowPlaying
    public var elapsedMs: Int
    public var headline: String
    public var sourceLine: String
    public var transport: TransportAvailability
    /// The progress bar accepts a drag to seek. Only Roon offers this; the speaker API has no seek.
    public var canSeek: Bool

    public init(source: PlaybackSource, nowPlaying: NowPlaying, elapsedMs: Int, headline: String,
                sourceLine: String, transport: TransportAvailability, canSeek: Bool = false) {
        self.source = source
        self.nowPlaying = nowPlaying
        self.elapsedMs = elapsedMs
        self.headline = headline
        self.sourceLine = sourceLine
        self.transport = transport
        self.canSeek = canSeek
    }
}

/// Picks the metadata source. Roon wins whenever its zone is available, except when
/// the speaker is on a physical input (nothing Roon knows about) or when Roon is idle
/// while the speaker reports playing (another sender, such as Spotify Connect).
public enum PlaybackResolver {
    public static func source(kef: NowPlaying, roon: RoonZone?) -> PlaybackSource {
        guard let roon else { return .kef }
        if kef.isPhysicalInput { return .kef }
        if !roon.isActive, kef.state == .playing { return .kef }
        return .roon
    }

    public static func snapshot(kef: KefPlayback, roon: RoonZone?, core: RoonCore?) -> PlaybackSnapshot {
        switch source(kef: kef.nowPlaying, roon: roon) {
        case .kef:
            return PlaybackSnapshot(source: .kef, nowPlaying: kef.nowPlaying, elapsedMs: kef.elapsedMs,
                                    headline: kef.headline, sourceLine: kef.sourceLine,
                                    transport: kef.nowPlaying.transport)
        case .roon:
            let zone = roon!
            let nowPlaying = zone.nowPlaying(core: core)
            return PlaybackSnapshot(source: .roon, nowPlaying: nowPlaying, elapsedMs: zone.elapsedMs,
                                    headline: nowPlaying.title ?? "Nothing playing",
                                    sourceLine: "Roon · \(zone.displayName)",
                                    transport: nowPlaying.transport,
                                    canSeek: zone.isSeekAllowed && nowPlaying.durationMs > 0)
        }
    }
}
