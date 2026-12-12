import XCTest
@testable import KefKit

@MainActor
final class SpeakerStoreTests: XCTestCase {
    private func makeAPI() throws -> FakeAPI {
        let api = FakeAPI()
        api.getResponses = [
            KefPath.volume: try JSONValue.parse(fixture("volume")),
            KefPath.mute: try JSONValue.parse(fixture("mute")),
            KefPath.maximumVolume: .array([.i32(100)]),
            KefPath.physicalSource: .array([.object(["type": .string("kefPhysicalSource"), "kefPhysicalSource": .string("wifi")])]),
            KefPath.speakerStatus: .array([.object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("powerOn")])]),
            KefPath.deviceName: .array([.object(["type": .string("string_"), "string_": .string("KEF LSX II LT")])]),
            KefPath.playerData: try JSONValue.parse(fixture("player-data-airplay")),
            KefPath.playTime: .array([.object(["type": .string("i64_"), "i64_": .number(5000)])]),
            KefPath.networkInfo: try JSONValue.parse(fixture("network-info-wired")),
        ]
        return api
    }

    func testStartConnectsAndLoadsInitialState() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.connection == .connected && store.nowPlaying.title == "Dr. Music" }
        XCTAssertTrue(ok)
        XCTAssertEqual(store.volume, 30)
        XCTAssertFalse(store.isMuted)
        XCTAssertEqual(store.maxVolume, 100)
        XCTAssertEqual(store.source, PhysicalSource(raw: "wifi"))
        XCTAssertEqual(store.status, .powerOn)
        XCTAssertEqual(store.deviceName, "KEF LSX II LT")
        XCTAssertEqual(store.playTimeMs, 5000)
        XCTAssertEqual(store.headline, "Dr. Music")
        XCTAssertEqual(store.networkMedium, .ethernet)
        XCTAssertEqual(store.sourceLine, "AirPlay · Ethernet")
    }

    /// The volume hotkeys ask this before they swallow a key press. A speaker that cannot
    /// take the write must answer no, so the key goes to macOS instead.
    func testAcceptsVolumeWritesOnlyWhileConnectedAndAwake() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        XCTAssertFalse(store.acceptsVolumeWrites, "not connected yet")

        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.connection == .connected }
        XCTAssertTrue(ok)
        XCTAssertTrue(store.acceptsVolumeWrites)

        let standby = JSONValue.object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("standby")])
        store.apply(PollItem(path: KefPath.speakerStatus, itemType: "update", value: standby))
        XCTAssertTrue(store.isStandby)
        XCTAssertFalse(store.acceptsVolumeWrites, "standby")

        let powerOn = JSONValue.object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("powerOn")])
        store.apply(PollItem(path: KefPath.speakerStatus, itemType: "update", value: powerOn))
        XCTAssertTrue(store.acceptsVolumeWrites)
    }

    func testSourceLineFallsBackToNetworkWithoutNetworkInfo() async throws {
        let api = try makeAPI()
        api.getResponses[KefPath.networkInfo] = nil
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.connection == .connected && store.hasLoadedNowPlaying }
        XCTAssertTrue(ok)
        XCTAssertEqual(store.networkMedium, .unknown)
        XCTAssertEqual(store.sourceLine, "AirPlay · Network")
    }

    func testNetworkInfoEventSwitchesMedium() async throws {
        let api = try makeAPI()
        let wireless = try JSONValue.parse(Data(#"{"type":"networkInfo","networkInfo":{"wired":{"state":"down"},"wireless":{"state":"up"}}}"#.utf8))
        api.pollResults = [.success([PollItem(path: KefPath.networkInfo, itemType: "update", value: wireless)])]
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.networkMedium == .wifi }
        XCTAssertTrue(ok)
        XCTAssertEqual(store.sourceLine, "AirPlay · Wi-Fi")
    }

    func testEventsUpdateState() async throws {
        let api = try makeAPI()
        api.pollResults = [.success([
            PollItem(path: KefPath.volume, itemType: "update", value: .i32(55)),
            PollItem(path: KefPath.mute, itemType: "update", value: .boolEnvelope(true)),
            PollItem(path: KefPath.playTime, itemType: "update", value: .object(["type": .string("i64_"), "i64_": .number(60172)])),
            PollItem(path: KefPath.speakerStatus, itemType: "update",
                     value: .object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("standby")])),
            PollItem(path: KefPath.playerData, itemType: "update", value: try JSONValue.parse(fixture("player-data-googlecast"))[0]),
        ])]
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.volume == 55 }
        XCTAssertTrue(ok)
        XCTAssertTrue(store.isMuted)
        XCTAssertEqual(store.playTimeMs, 60172)
        XCTAssertTrue(store.isStandby)
        XCTAssertEqual(store.headline, "Casting Roon")
    }

    func testDisconnectedMarksReconnectingAndKeepsState() async throws {
        let api = try makeAPI()
        api.subscribeResults = [.success("{q1}"), .success("{q2}")]
        api.pollResults = [.failure(.transport("cable pulled"))]
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let sawReconnecting = await waitUntil(timeout: 4) {
            if case .reconnecting = store.connection { return true }
            return false
        }
        XCTAssertTrue(sawReconnecting)
        XCTAssertEqual(store.volume, 30)
        let recovered = await waitUntil(timeout: 4) { store.connection == .connected && api.subscribeCount == 2 }
        XCTAssertTrue(recovered)
    }

    func testSetVolumeIsOptimisticClampedAndCoalesced() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(50))

        // A synchronous burst: the writer task only runs once we suspend, so one write with the last value.
        for v in [31, 32, 33, 34, 35, 140] {
            store.setVolume(v)
        }
        XCTAssertEqual(store.volume, 100) // clamped to maxVolume immediately
        _ = await waitUntil { api.setCalls.count == 1 }
        XCTAssertEqual(api.setCalls.last?.value, .i32(100))

        // A value written immediately, then two more during the 50 ms coalescing sleep: only the last is written.
        store.setVolume(50)
        _ = await waitUntil { api.setCalls.count == 2 }
        store.setVolume(51)
        store.setVolume(52)
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(api.setCalls.map(\.value), [.i32(100), .i32(50), .i32(52)])
        XCTAssertEqual(api.setCalls.last?.path, KefPath.volume)
        XCTAssertEqual(api.setCalls.last?.roles, "value")
    }

    func testEchoOfOwnWriteIsIgnoredButOtherValuesApply() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10))
        store.setVolume(40)
        _ = await waitUntil { api.setCalls.count == 1 }
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(40))) // echo
        XCTAssertEqual(store.volume, 40)
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(41))) // remote
        XCTAssertEqual(store.volume, 41)
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(40))) // echo already consumed → real
        XCTAssertEqual(store.volume, 40)
    }

    func testExpiredEchoIsApplied() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10), echoTTL: 0.05)
        store.setVolume(40)
        _ = await waitUntil { api.setCalls.count == 1 }
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(20))) // remote changed meanwhile
        XCTAssertEqual(store.volume, 20)
        try await Task.sleep(for: .milliseconds(100))
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(40))) // late echo, expired → applied
        XCTAssertEqual(store.volume, 40)
    }

    func testMultipleOutstandingVolumeEchoesAreTrackedIndependently() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10))
        store.setVolume(50)
        _ = await waitUntil { api.setCalls.count == 1 }
        store.setVolume(52)
        _ = await waitUntil { api.setCalls.count == 2 }
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(50))) // echo of the first (superseded) write
        XCTAssertEqual(store.volume, 52)
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(52))) // echo of the second write
        XCTAssertEqual(store.volume, 52)
    }

    func testMultipleOutstandingMuteEchoesAreTrackedIndependently() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        await store.toggleMute() // false -> true
        await store.toggleMute() // true -> false
        XCTAssertFalse(store.isMuted)
        store.apply(PollItem(path: KefPath.mute, itemType: "update", value: .boolEnvelope(true))) // echo of the first write
        XCTAssertFalse(store.isMuted)
        store.apply(PollItem(path: KefPath.mute, itemType: "update", value: .boolEnvelope(false))) // echo of the second write
        XCTAssertFalse(store.isMuted)
    }

    func testFailedVolumeWriteRevertsFromSpeaker() async throws {
        let api = try makeAPI()
        api.setError = .http(status: 500, body: "nope")
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10))
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(30)))
        store.setVolume(70)
        XCTAssertEqual(store.volume, 70)
        let reverted = await waitUntil { store.volume == 30 && store.lastError != nil }
        XCTAssertTrue(reverted)
    }

    func testToggleMuteWritesBoolEnvelopeAndRevertsOnFailure() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        await store.toggleMute()
        XCTAssertTrue(store.isMuted)
        XCTAssertEqual(api.setCalls.last?.path, KefPath.mute)
        XCTAssertEqual(api.setCalls.last?.value, .boolEnvelope(true))

        api.setError = .transport("down")
        await store.toggleMute()
        XCTAssertTrue(store.isMuted) // reverted back to true after failed write of false
        XCTAssertNotNil(store.lastError)
    }

    func testStopInvalidatesInFlightWriterSoNewWritesWin() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10))
        store.setVolume(10)
        store.stop()
        store.setVolume(20)
        store.setVolume(30)
        try await Task.sleep(for: .milliseconds(200))
        let values = api.setCalls.map(\.value)
        XCTAssertEqual(values.last, .i32(30))
        XCTAssertEqual(values.firstIndex(of: .i32(30)), values.count - 1) // nothing landed after 30
        XCTAssertEqual(store.volume, 30)
    }

    func testTogglePowerWritesStandbySourceWhenOn() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.speakerStatus, itemType: "update",
                             value: .object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("powerOn")])))
        await store.togglePower()
        XCTAssertEqual(api.setCalls.last?.path, KefPath.physicalSource)
        XCTAssertEqual(api.setCalls.last?.roles, "value")
        XCTAssertEqual(api.setCalls.last?.value["kefPhysicalSource"].stringValue, "standby")
    }

    func testTogglePowerWritesPowerOnWhenInStandby() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.speakerStatus, itemType: "update",
                             value: .object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("standby")])))
        XCTAssertTrue(store.isStandby)
        await store.togglePower()
        XCTAssertEqual(api.setCalls.last?.path, KefPath.speakerStatus)
        XCTAssertEqual(api.setCalls.last?.value["kefSpeakerStatus"].stringValue, "powerOn")
    }

    func testPowerStatusEventAfterPowerOnIsApplied() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        let standby = JSONValue.object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("standby")])
        let powerOn = JSONValue.object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("powerOn")])
        store.apply(PollItem(path: KefPath.speakerStatus, itemType: "update", value: standby))
        await store.togglePower()
        store.apply(PollItem(path: KefPath.speakerStatus, itemType: "update", value: powerOn)) // the speaker's status change, not an echo
        XCTAssertEqual(store.status, .powerOn)
        XCTAssertFalse(store.isStandby)
    }

    func testPlayPauseSendsStopWhenSourceListsNoControls() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.playerData, itemType: "update", value: try JSONValue.parse(fixture("player-data-airplay"))[0]))
        await store.playPause()
        XCTAssertEqual(api.setCalls.last?.path, KefPath.playerControl)
        XCTAssertEqual(api.setCalls.last?.roles, "activate")
        XCTAssertEqual(api.setCalls.last?.value, .control("stop"))
    }

    func testMuteIsHeldBySourceOnlyWhileAirPlayPlaysMuted() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.playerData, itemType: "update", value: try JSONValue.parse(fixture("player-data-airplay"))[0]))
        XCTAssertFalse(store.muteHeldBySource)
        store.apply(PollItem(path: KefPath.mute, itemType: "update", value: .boolEnvelope(true)))
        XCTAssertTrue(store.muteHeldBySource)
        XCTAssertEqual(store.muteHint, "Unmute from the AirPlay source.")
        store.apply(PollItem(path: KefPath.playerData, itemType: "update", value: try JSONValue.parse(fixture("player-data-googlecast"))[0]))
        XCTAssertFalse(store.muteHeldBySource)
        XCTAssertNil(store.muteHint)
    }

    func testTransportCommandsUseActivateRole() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.apply(PollItem(path: KefPath.playerData, itemType: "update", value: try JSONValue.parse(fixture("player-data-googlecast"))[0]))
        await store.playPause()
        await store.next()
        await store.previous()
        XCTAssertEqual(api.setCalls.map(\.path), [KefPath.playerControl, KefPath.playerControl, KefPath.playerControl])
        XCTAssertEqual(api.setCalls.map(\.roles), ["activate", "activate", "activate"])
        XCTAssertEqual(api.setCalls.map(\.value), [.control("pause"), .control("next"), .control("previous")])
    }

    func testInvalidPathDuringRefreshDoesNotBreakOthers() async throws {
        let api = try makeAPI()
        api.getErrors[KefPath.playTime] = .invalidPath(KefPath.playTime)
        let store = SpeakerStore(api: api)
        await store.refreshAll()
        XCTAssertEqual(store.volume, 30)
        XCTAssertEqual(store.deviceName, "KEF LSX II LT")
        XCTAssertEqual(store.playTimeMs, 0)
    }
}
