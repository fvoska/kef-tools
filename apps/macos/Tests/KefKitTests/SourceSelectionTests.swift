import XCTest
@testable import KefKit

@MainActor
final class SourceSelectionTests: XCTestCase {
    private func source(_ raw: String) -> JSONValue {
        .object(["type": .string("kefPhysicalSource"), "kefPhysicalSource": .string(raw)])
    }

    func testSelectableListsTheInputsVerifiedOnTheLSXIILT() {
        XCTAssertEqual(PhysicalSource.selectable.map(\.raw), ["wifi", "bluetooth", "tv", "optical", "usb"])
    }

    func testStandbyAndUnknownAreNotSelectable() {
        XCTAssertFalse(PhysicalSource(raw: "standby").isSelectable)
        XCTAssertFalse(PhysicalSource.unknown.isSelectable)
        XCTAssertFalse(PhysicalSource(raw: "").isSelectable)
        XCTAssertTrue(PhysicalSource(raw: "coaxial").isSelectable)
        XCTAssertTrue(PhysicalSource(raw: "optical").isSelectable)
    }

    func testAvailableSourcesIsTheVerifiedListWhenTheActiveInputIsInIt() {
        let store = SpeakerStore(api: FakeAPI())
        store.apply(PollItem(path: KefPath.physicalSource, itemType: "update", value: source("optical")))
        XCTAssertEqual(store.availableSources, PhysicalSource.selectable)
    }

    func testAvailableSourcesAppendsAnActiveInputFromAnotherModel() {
        let store = SpeakerStore(api: FakeAPI())
        store.apply(PollItem(path: KefPath.physicalSource, itemType: "update", value: source("coaxial")))
        XCTAssertEqual(store.availableSources, PhysicalSource.selectable + [PhysicalSource(raw: "coaxial")])
    }

    func testAvailableSourcesIgnoresStandbyAndUnknown() {
        let store = SpeakerStore(api: FakeAPI())
        XCTAssertEqual(store.availableSources, PhysicalSource.selectable)
        store.apply(PollItem(path: KefPath.physicalSource, itemType: "update", value: source("standby")))
        XCTAssertEqual(store.availableSources, PhysicalSource.selectable)
    }

    func testSelectSourceWritesThePhysicalSourceEnvelope() async {
        let api = FakeAPI()
        let store = SpeakerStore(api: api)
        await store.selectSource(PhysicalSource(raw: "optical"))
        XCTAssertEqual(api.setCalls.count, 1)
        XCTAssertEqual(api.setCalls.last?.path, KefPath.physicalSource)
        XCTAssertEqual(api.setCalls.last?.roles, "value")
        XCTAssertEqual(api.setCalls.last?.value, source("optical"))
    }

    /// The write is not applied optimistically; the speaker's echo IS the state change.
    func testSourceEventAfterSelectSourceIsApplied() async {
        let api = FakeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.physicalSource, itemType: "update", value: source("usb")))
        await store.selectSource(PhysicalSource(raw: "optical"))
        XCTAssertEqual(store.source.raw, "usb")
        store.apply(PollItem(path: KefPath.physicalSource, itemType: "update", value: source("optical")))
        XCTAssertEqual(store.source.raw, "optical")
    }

    func testSelectingTheActiveSourceDoesNotWrite() async {
        let api = FakeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.physicalSource, itemType: "update", value: source("usb")))
        await store.selectSource(PhysicalSource(raw: "usb"))
        XCTAssertTrue(api.setCalls.isEmpty)
    }

    func testSelectSourceStartsACooldownThatBlocksFurtherSwitches() async {
        let api = FakeAPI()
        let store = SpeakerStore(api: api, sourceSwitchCooldown: .milliseconds(200))
        XCTAssertFalse(store.isSwitchingSource)
        await store.selectSource(PhysicalSource(raw: "optical"))
        XCTAssertTrue(store.isSwitchingSource)
        await store.selectSource(PhysicalSource(raw: "tv"))
        XCTAssertEqual(api.setCalls.count, 1, "second switch inside the cooldown must not write")
        let cleared = await waitUntil { !store.isSwitchingSource }
        XCTAssertTrue(cleared)
        await store.selectSource(PhysicalSource(raw: "tv"))
        XCTAssertEqual(api.setCalls.count, 2)
    }

    func testFailedSelectSourceDoesNotStartACooldown() async {
        let api = FakeAPI()
        api.setError = .http(status: 500, body: "nope")
        let store = SpeakerStore(api: api, sourceSwitchCooldown: .seconds(10))
        await store.selectSource(PhysicalSource(raw: "optical"))
        XCTAssertFalse(store.isSwitchingSource)
    }

    func testStopEndsTheCooldown() async {
        let api = FakeAPI()
        let store = SpeakerStore(api: api, sourceSwitchCooldown: .seconds(10))
        await store.selectSource(PhysicalSource(raw: "optical"))
        XCTAssertTrue(store.isSwitchingSource)
        store.stop()
        XCTAssertFalse(store.isSwitchingSource)
    }

    func testFailedSelectSourceReportsAnError() async {
        let api = FakeAPI()
        api.setError = .http(status: 500, body: "nope")
        let store = SpeakerStore(api: api)
        await store.selectSource(PhysicalSource(raw: "optical"))
        XCTAssertNotNil(store.lastError)
    }
}
