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
    /// The progress bar accepts a drag to seek: Roon, or Music Assistant while it plays. The
    /// speaker API has no seek.
    public var canSeek: Bool
    /// Set when `elapsedMs` is as of this moment and runs on in real time (Music Assistant's
    /// clock, which is not pushed); nil when the source pushes the position itself.
    public var elapsedRunsSince: Date?
    /// The speaker plays Music Assistant's AirPlay stream: seeking goes to MA.
    public var fromMusicAssistant: Bool

    public init(source: PlaybackSource, nowPlaying: NowPlaying, elapsedMs: Int, headline: String,
                sourceLine: String, transport: TransportAvailability, canSeek: Bool = false,
                elapsedRunsSince: Date? = nil, fromMusicAssistant: Bool = false) {
        self.source = source
        self.nowPlaying = nowPlaying
        self.elapsedMs = elapsedMs
        self.headline = headline
        self.sourceLine = sourceLine
        self.transport = transport
        self.canSeek = canSeek
        self.elapsedRunsSince = elapsedRunsSince
        self.fromMusicAssistant = fromMusicAssistant
    }

    /// `elapsedMs` at `date`, for a position that runs on (`elapsedRunsSince`).
    public func elapsedMs(at date: Date) -> Int {
        guard let since = elapsedRunsSince else { return elapsedMs }
        let ms = elapsedMs + max(0, Int((date.timeIntervalSince(since) * 1000).rounded()))
        return nowPlaying.durationMs > 0 ? min(ms, nowPlaying.durationMs) : ms
    }
}

/// Picks the metadata source:
///
/// - the speaker when no Roon zone is available or the speaker is on a physical input
///   (nothing Roon knows about);
/// - Roon while its zone plays;
/// - the speaker while it plays (another sender: Music Assistant, Spotify Connect);
/// - when neither plays, the one that played last (`lastActive`), so a pause keeps the
///   widget, and the next play, on the player that was paused. Roon when that is unknown.
public enum PlaybackResolver {
    public static func source(kef: NowPlaying, roon: RoonZone?, lastActive: PlaybackSource? = nil) -> PlaybackSource {
        guard let roon else { return .kef }
        if kef.isPhysicalInput { return .kef }
        if roon.isActive { return .roon }
        if kef.state == .playing { return isRoonStream(kef: kef, roon: roon) ? .roon : .kef }
        return lastActive ?? .roon
    }

    /// Which source is playing right now, if any: what `lastActive` should remember.
    public static func activeSource(kef: NowPlaying, roon: RoonZone?) -> PlaybackSource? {
        if let roon, roon.isActive, !kef.isPhysicalInput { return .roon }
        if kef.state == .playing {
            if let roon, isRoonStream(kef: kef, roon: roon) { return nil }
            return .kef
        }
        return nil
    }

    /// The speaker plays the track the Roon zone holds: Roon's own AirPlay stream. After a
    /// pause in Roon, the speaker keeps reporting it as playing (observed 2026-12-14: still
    /// "playing" 9 s after Roon said paused), so it is not another sender.
    public static func isRoonStream(kef: NowPlaying, roon: RoonZone) -> Bool {
        guard !kef.isPhysicalInput,
              let speaker = kef.title?.trimmingCharacters(in: .whitespacesAndNewlines), !speaker.isEmpty,
              let zone = roon.nowPlaying?.title?.trimmingCharacters(in: .whitespacesAndNewlines) else { return false }
        return speaker.caseInsensitiveCompare(zone) == .orderedSame
    }

    public static func snapshot(kef: KefPlayback, roon: RoonZone?, core: RoonCore?,
                                lastActive: PlaybackSource? = nil) -> PlaybackSnapshot {
        switch source(kef: kef.nowPlaying, roon: roon, lastActive: lastActive) {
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
