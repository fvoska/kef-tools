import XCTest
import KefKit
@testable import RoonKit

final class RoonZoneTests: XCTestCase {
    static let kefZoneID = "160186516d8f435ce00790d2034e00fdbf59"
    static let core = RoonCore(id: "1ebbcad0-2151-42fa-8bdd-fbab65ed940c", name: "nucbuntu",
                               version: "2.71 (build 1683) production", httpBase: URL(string: "http://192.168.1.41:9330")!)

    private func subscribedList() throws -> RoonZoneList {
        RoonZoneList(subscribed: try JSONValue.parse(fixture("zones-subscribed")))
    }

    func testParsesSubscribedFixture() throws {
        let list = try subscribedList()
        XCTAssertEqual(list.byID.count, 2)
        let kef = try XCTUnwrap(list.byID[Self.kefZoneID])
        XCTAssertEqual(kef.displayName, "KEF")
        XCTAssertEqual(kef.state, .paused)
        XCTAssertTrue(kef.isNextAllowed)
        XCTAssertTrue(kef.isPreviousAllowed)
        XCTAssertTrue(kef.isPlayAllowed)
        XCTAssertFalse(kef.isPauseAllowed)
        XCTAssertTrue(kef.isSeekAllowed)
        XCTAssertEqual(kef.nowPlaying?.title, "Cat")
        XCTAssertEqual(kef.nowPlaying?.artist, "C418")
        XCTAssertEqual(kef.nowPlaying?.album, "Minecraft Volume Alpha")
        XCTAssertEqual(kef.nowPlaying?.imageKey, "8f78b7c78c54c1d89b346a9904675a0a")
        XCTAssertEqual(kef.nowPlaying?.lengthSeconds, 186)
        XCTAssertEqual(kef.nowPlaying?.seekPositionSeconds, 39)

        let dining = try XCTUnwrap(list.sorted.first { $0.displayName == "Dining Room" })
        XCTAssertEqual(dining.state, .stopped)
        XCTAssertNil(dining.nowPlaying)
        XCTAssertEqual(list.sorted.map(\.displayName), ["Dining Room", "KEF"])
    }

    func testNowPlayingMapping() throws {
        let kef = try XCTUnwrap(subscribedList().byID[Self.kefZoneID])
        let nowPlaying = kef.nowPlaying(core: Self.core)
        XCTAssertEqual(nowPlaying.state, .paused)
        XCTAssertEqual(nowPlaying.title, "Cat")
        XCTAssertEqual(nowPlaying.artist, "C418")
        XCTAssertEqual(nowPlaying.album, "Minecraft Volume Alpha")
        XCTAssertEqual(nowPlaying.durationMs, 186_000)
        XCTAssertEqual(kef.elapsedMs, 39_000)
        XCTAssertEqual(nowPlaying.serviceName, "Roon")
        XCTAssertEqual(nowPlaying.serviceID, "roon")
        XCTAssertEqual(nowPlaying.controls, Controls(pause: true, next: true, previous: true))
        XCTAssertEqual(nowPlaying.coverURL?.absoluteString,
                       "http://192.168.1.41:9330/api/image/8f78b7c78c54c1d89b346a9904675a0a?scale=fit&width=300&height=300")
        XCTAssertFalse(nowPlaying.isPhysicalInput)
        XCTAssertEqual(nowPlaying.transport, TransportAvailability(previous: true, next: true, playPause: true))
    }

    func testNowPlayingWithoutCoreHasNoCover() throws {
        let kef = try XCTUnwrap(subscribedList().byID[Self.kefZoneID])
        XCTAssertNil(kef.nowPlaying(core: nil).coverURL)
    }

    func testLoadingCountsAsPlaying() {
        let zone = RoonZone(id: "z", displayName: "Z", state: .loading)
        XCTAssertTrue(zone.isActive)
        XCTAssertEqual(zone.nowPlaying(core: nil).state, .playing)
        XCTAssertEqual(RoonZone(id: "z", displayName: "Z", state: .stopped).nowPlaying(core: nil).state, .stopped)
        XCTAssertEqual(RoonZone(id: "z", displayName: "Z", state: .unknown("odd")).nowPlaying(core: nil).state, .unknown("odd"))
    }

    func testUnknownStateKeepsRaw() {
        XCTAssertEqual(RoonZoneState(raw: "odd"), .unknown("odd"))
        XCTAssertEqual(RoonZoneState(raw: nil), .unknown(""))
        XCTAssertFalse(RoonZoneState(raw: "paused").isActive)
    }

    func testZoneWithoutIDIsRejected() throws {
        XCTAssertNil(RoonZone(json: .object(["display_name": .string("no id")])))
        let minimal = try XCTUnwrap(RoonZone(json: .object(["zone_id": .string("z1")])))
        XCTAssertEqual(minimal.displayName, "z1")
        XCTAssertEqual(minimal.state, .unknown(""))
        XCTAssertFalse(minimal.isSeekAllowed)
        XCTAssertNil(minimal.nowPlaying)
    }

    func testApplyChangedReplacesZone() throws {
        var list = try subscribedList()
        let changed = try JSONValue.parse(Data(#"""
        {"zones_changed":[{"zone_id":"\#(Self.kefZoneID)","display_name":"KEF","state":"playing","is_pause_allowed":true,
          "now_playing":{"three_line":{"line1":"Wet Hands","line2":"C418","line3":"Minecraft Volume Alpha"},"length":90,"seek_position":1}}]}
        """#.utf8))
        list.apply(changed: changed)
        let kef = try XCTUnwrap(list.byID[Self.kefZoneID])
        XCTAssertEqual(kef.state, .playing)
        XCTAssertTrue(kef.isPauseAllowed)
        XCTAssertFalse(kef.isNextAllowed) // absent flags reset: the changed zone is a full record
        XCTAssertEqual(kef.nowPlaying?.title, "Wet Hands")
        XCTAssertEqual(list.byID.count, 2)
    }

    func testApplyAddedAndRemoved() throws {
        var list = try subscribedList()
        list.apply(changed: try JSONValue.parse(Data(#"{"zones_added":[{"zone_id":"new","display_name":"Attic","state":"stopped"}],"zones_removed":["\#(Self.kefZoneID)"]}"#.utf8)))
        XCTAssertNil(list.byID[Self.kefZoneID])
        XCTAssertEqual(list.byID["new"]?.displayName, "Attic")
        XCTAssertEqual(list.sorted.map(\.displayName), ["Attic", "Dining Room"])
    }

    func testApplySeekOnlyUpdatesPosition() throws {
        var list = try subscribedList()
        list.apply(changed: try JSONValue.parse(Data(#"{"zones_seek_changed":[{"zone_id":"\#(Self.kefZoneID)","seek_position":40,"queue_time_remaining":859},{"zone_id":"missing","seek_position":1}]}"#.utf8)))
        let kef = try XCTUnwrap(list.byID[Self.kefZoneID])
        XCTAssertEqual(kef.nowPlaying?.seekPositionSeconds, 40)
        XCTAssertEqual(kef.nowPlaying?.title, "Cat")
        XCTAssertEqual(kef.elapsedMs, 40_000)
        XCTAssertNil(list.byID["missing"])
    }

    func testApplyEmptyChangeIsNoop() throws {
        var list = try subscribedList()
        let before = list
        list.apply(changed: .object([:]))
        XCTAssertEqual(list, before)
    }

    func testImageURL() {
        XCTAssertEqual(Self.core.imageURL(key: "abc").absoluteString,
                       "http://192.168.1.41:9330/api/image/abc?scale=fit&width=300&height=300")
    }
}
