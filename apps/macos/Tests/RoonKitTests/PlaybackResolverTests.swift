import XCTest
import KefKit
@testable import RoonKit

final class PlaybackResolverTests: XCTestCase {
    private let core = RoonCore(id: "c", name: "nucbuntu", version: "2.71", httpBase: URL(string: "http://192.168.1.41:9330")!)

    private func zone(_ state: RoonZoneState, title: String? = "Cat") -> RoonZone {
        RoonZone(id: "z", displayName: "KEF", state: state, isPlayAllowed: state != .playing,
                 isPauseAllowed: state == .playing, isNextAllowed: true, isPreviousAllowed: false, isSeekAllowed: true,
                 nowPlaying: title.map { RoonNowPlaying(title: $0, artist: "C418", album: "Alpha", imageKey: "k",
                                                        lengthSeconds: 186, seekPositionSeconds: 39) })
    }

    private func kef(_ state: PlaybackState, physical: Bool = false, serviceID: String? = "airplay") -> KefPlayback {
        KefPlayback(nowPlaying: NowPlaying(state: state, title: "Speaker title", serviceName: "AirPlay", serviceID: serviceID,
                                           playLogicPath: physical ? "kef:/playlogic" : nil),
                    elapsedMs: 5000, headline: "Speaker title", sourceLine: "AirPlay · Ethernet")
    }

    func testNoZoneFallsBackToKef() {
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.playing).nowPlaying, roon: nil), .kef)
    }

    func testPhysicalInputAlwaysKef() {
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.playing, physical: true).nowPlaying, roon: zone(.playing)), .kef)
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.stopped, physical: true).nowPlaying, roon: zone(.paused)), .kef)
    }

    func testIdleRoonWhileSpeakerPlaysIsKef() {
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.playing).nowPlaying, roon: zone(.paused)), .kef)
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.playing).nowPlaying, roon: zone(.stopped)), .kef)
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.playing).nowPlaying, roon: zone(.unknown("x"))), .kef)
    }

    func testActiveRoonWins() {
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.playing).nowPlaying, roon: zone(.playing)), .roon)
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.stopped).nowPlaying, roon: zone(.loading)), .roon)
    }

    func testBothIdlePrefersRoon() {
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.paused).nowPlaying, roon: zone(.paused)), .roon)
        XCTAssertEqual(PlaybackResolver.source(kef: kef(.stopped).nowPlaying, roon: zone(.stopped)), .roon)
    }

    func testRoonSnapshotFields() {
        let snapshot = PlaybackResolver.snapshot(kef: kef(.paused), roon: zone(.paused), core: core)
        XCTAssertEqual(snapshot.source, .roon)
        XCTAssertEqual(snapshot.headline, "Cat")
        XCTAssertEqual(snapshot.nowPlaying.artist, "C418")
        XCTAssertEqual(snapshot.nowPlaying.album, "Alpha")
        XCTAssertEqual(snapshot.nowPlaying.state, .paused)
        XCTAssertEqual(snapshot.nowPlaying.durationMs, 186_000)
        XCTAssertEqual(snapshot.elapsedMs, 39_000)
        XCTAssertEqual(snapshot.sourceLine, "Roon · KEF")
        XCTAssertEqual(snapshot.nowPlaying.coverURL?.absoluteString, "http://192.168.1.41:9330/api/image/k?scale=fit&width=300&height=300")
        XCTAssertEqual(snapshot.transport, TransportAvailability(previous: false, next: true, playPause: true))
        XCTAssertNil(snapshot.transport.hint)
        XCTAssertTrue(snapshot.canSeek)
    }

    func testSeekRequiresFlagAndDuration() {
        var noSeek = zone(.playing)
        noSeek.isSeekAllowed = false
        XCTAssertFalse(PlaybackResolver.snapshot(kef: kef(.stopped), roon: noSeek, core: core).canSeek)
        XCTAssertFalse(PlaybackResolver.snapshot(kef: kef(.stopped), roon: zone(.stopped, title: nil), core: core).canSeek)
        XCTAssertFalse(PlaybackResolver.snapshot(kef: kef(.playing), roon: nil, core: core).canSeek)
    }

    func testRoonSnapshotWithoutTrack() {
        let snapshot = PlaybackResolver.snapshot(kef: kef(.stopped), roon: zone(.stopped, title: nil), core: core)
        XCTAssertEqual(snapshot.headline, "Nothing playing")
        XCTAssertEqual(snapshot.nowPlaying.durationMs, 0)
        XCTAssertNil(snapshot.nowPlaying.coverURL)
    }

    func testKefSnapshotPassesThrough() {
        let input = kef(.playing)
        let snapshot = PlaybackResolver.snapshot(kef: input, roon: nil, core: core)
        XCTAssertEqual(snapshot.source, .kef)
        XCTAssertEqual(snapshot.nowPlaying, input.nowPlaying)
        XCTAssertEqual(snapshot.elapsedMs, 5000)
        XCTAssertEqual(snapshot.headline, "Speaker title")
        XCTAssertEqual(snapshot.sourceLine, "AirPlay · Ethernet")
        XCTAssertEqual(snapshot.transport, input.nowPlaying.transport)
    }
}
