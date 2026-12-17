import XCTest
import KefKit
@testable import RoonKit

@MainActor
final class RoonStoreTests: XCTestCase {
    private func makeStore(core: ScriptedCore, tokens: [String: String] = [ScriptedCore.coreID: ScriptedCore.token],
                           locator: RoonCoreLocator? = nil) -> RoonStore {
        let session = RoonSession(extension: .kefNow(version: "0.1.0"), tokens: InMemoryRoonTokenStore(tokens: tokens),
                                  locator: locator ?? FixedLocator(endpoints: [RoonSessionTests.endpoint]),
                                  socketFactory: { _ in core.socket }, approvalGrace: .milliseconds(1),
                                  sleep: { d in
                                      if d < .seconds(2) { try? await Task.sleep(for: d) } else { await Task.yield() }
                                  })
        return RoonStore(session: session)
    }

    func testEventsDriveState() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        XCTAssertEqual(store.connection, .off)
        XCTAssertFalse(store.isActive)
        store.start(manualAddress: nil)
        defer { store.stop() }
        XCTAssertTrue(store.isActive)
        let loaded = await waitUntil { await MainActor.run { store.zones.count == 2 } }
        XCTAssertTrue(loaded)
        XCTAssertEqual(store.connection, .connected("nucbuntu"))
        XCTAssertEqual(store.core?.id, ScriptedCore.coreID)
        XCTAssertEqual(store.zones.map(\.displayName), ["Dining Room", "KEF"])
        XCTAssertEqual(store.statusText, "Connected to nucbuntu")

        // A seek update flows through to the zone.
        let subscribeID = core.socket.sentRequests.first { $0.name.hasSuffix("subscribe_zones") }!.requestID
        let seek = JSONValue.object(["zones_seek_changed": .array([.object([
            "zone_id": .string(RoonZoneTests.kefZoneID), "seek_position": .number(41),
        ])])])
        core.socket.push(MooMessage(verb: .continue, name: "Changed", requestID: subscribeID, body: try seek.encoded()))
        let seeked = await waitUntil { await MainActor.run { store.zones.first { $0.displayName == "KEF" }?.elapsedMs == 41_000 } }
        XCTAssertTrue(seeked)

        // Losing the core clears the zones and flags reconnecting.
        core.socket.close()
        let dropped = await waitUntil { await MainActor.run {
            if case .reconnecting = store.connection { return true }
            return false
        } }
        XCTAssertTrue(dropped)
        XCTAssertTrue(store.zones.isEmpty)
    }

    /// A zone change (here: playing → paused) must reach observers of `selectedZone`. The
    /// widget's play/pause button stayed on ⏸ after a pause in Roon, because `selectedZone`
    /// read only storage that observation ignores (observed 2026-12-14).
    func testZoneChangeNotifiesSelectedZoneObservers() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        store.selectedZoneID = RoonZoneTests.kefZoneID
        store.start(manualAddress: nil)
        defer { store.stop() }
        let loaded = await waitUntil { await MainActor.run { store.selectedZone != nil } }
        XCTAssertTrue(loaded)

        nonisolated(unsafe) var notified = false
        withObservationTracking { _ = store.selectedZone } onChange: { notified = true }

        let subscribeID = core.socket.sentRequests.first { $0.name.hasSuffix("subscribe_zones") }!.requestID
        var zone = try XCTUnwrap(store.selectedZone)
        let paused: RoonZoneState = zone.state == .paused ? .playing : .paused
        zone.state = paused
        let changed = JSONValue.object(["zones_changed": .array([.object([
            "zone_id": .string(zone.id), "display_name": .string(zone.displayName),
            "state": .string(paused == .paused ? "paused" : "playing"),
        ])])])
        core.socket.push(MooMessage(verb: .continue, name: "Changed", requestID: subscribeID, body: try changed.encoded()))
        let applied = await waitUntil { await MainActor.run { store.selectedZone?.state == paused } }
        XCTAssertTrue(applied)
        XCTAssertTrue(notified, "observers of selectedZone were not told about the zone change")
    }

    func testSelectedZoneRequiresConnectionAndPresence() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        store.selectedZoneID = RoonZoneTests.kefZoneID
        XCTAssertNil(store.selectedZone) // off
        store.start(manualAddress: nil)
        defer { store.stop() }
        let loaded = await waitUntil { await MainActor.run { store.selectedZone != nil } }
        XCTAssertTrue(loaded)
        XCTAssertEqual(store.selectedZone?.displayName, "KEF")
        store.selectedZoneID = "not-a-zone"
        XCTAssertNil(store.selectedZone)
        store.selectedZoneID = nil
        XCTAssertNil(store.selectedZone)
    }

    func testStopResetsToOff() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        store.start(manualAddress: nil)
        _ = await waitUntil { await MainActor.run { store.zones.count == 2 } }
        store.stop()
        XCTAssertEqual(store.connection, .off)
        XCTAssertNil(store.core)
        XCTAssertTrue(store.zones.isEmpty)
        XCTAssertFalse(store.isActive)
    }

    func testAwaitingApprovalStatus() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core, tokens: [:])
        store.start(manualAddress: nil)
        defer { store.stop() }
        let waiting = await waitUntil { await MainActor.run { store.connection == .awaitingApproval("nucbuntu") } }
        XCTAssertTrue(waiting)
        XCTAssertTrue(store.statusText.contains("Settings → Extensions"))
    }

    func testPlayPauseSendsControl() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        store.selectedZoneID = RoonZoneTests.kefZoneID
        store.start(manualAddress: nil)
        defer { store.stop() }
        _ = await waitUntil { await MainActor.run { store.selectedZone != nil } }
        await store.playPause()
        await store.next()
        await store.previous()
        let controls = core.socket.sentRequests.filter { $0.name == "com.roonlabs.transport:2/control" }
        XCTAssertEqual(controls.map { $0.jsonBody?["control"].stringValue }, ["playpause", "next", "previous"])
        XCTAssertEqual(controls.first?.jsonBody?["zone_or_output_id"].stringValue, RoonZoneTests.kefZoneID)
        XCTAssertNil(store.lastError)
    }

    func testSeekAppliesLocallyAndSendsRequest() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        store.selectedZoneID = RoonZoneTests.kefZoneID
        store.start(manualAddress: nil)
        defer { store.stop() }
        _ = await waitUntil { await MainActor.run { store.selectedZone != nil } }
        await store.seek(toMs: 95_400)
        XCTAssertEqual(store.selectedZone?.elapsedMs, 95_000)
        let seek = try XCTUnwrap(core.socket.sentRequests.first { $0.name == "com.roonlabs.transport:2/seek" })
        XCTAssertEqual(seek.jsonBody?["seconds"].intValue, 95)
        XCTAssertEqual(seek.jsonBody?["zone_or_output_id"].stringValue, RoonZoneTests.kefZoneID)
        XCTAssertNil(store.lastError)
    }

    func testSeekWithoutSeekableZoneSetsLastError() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        await store.seek(toMs: 1000)
        XCTAssertEqual(store.lastError, "Roon seek failed: no seekable zone")
        XCTAssertTrue(core.socket.sentRequests.isEmpty)
    }

    func testControlFailureSetsLastError() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        core.controlStatus = "InvalidRequest"
        let store = makeStore(core: core)
        store.selectedZoneID = RoonZoneTests.kefZoneID
        store.start(manualAddress: nil)
        defer { store.stop() }
        _ = await waitUntil { await MainActor.run { store.selectedZone != nil } }
        await store.next()
        XCTAssertEqual(store.lastError, "Roon next failed: InvalidRequest")
    }

    func testControlWithoutZoneSetsLastError() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let store = makeStore(core: core)
        await store.playPause()
        XCTAssertEqual(store.lastError, "Roon playpause failed: no zone available")
        XCTAssertTrue(core.socket.sentRequests.isEmpty)
    }
}
