import XCTest
@testable import KefKit

private struct ScriptedLocator: SpeakerLocator {
    let candidates: [String]

    func hosts() -> AsyncStream<String> {
        AsyncStream { continuation in
            for host in candidates { continuation.yield(host) }
            continuation.finish()
        }
    }
}

private struct NeverEndingLocator: SpeakerLocator {
    func hosts() -> AsyncStream<String> {
        AsyncStream { _ in }
    }
}

@MainActor
final class SpeakerDiscoveryTests: XCTestCase {
    func testConfirmedHostsAreListedOnceAndSortedByName() async {
        let locator = ScriptedLocator(candidates: ["192.168.1.22", "192.168.1.50", "192.168.1.22", "192.168.1.9"])
        let discovery = SpeakerDiscovery(locator: locator) { host in
            switch host {
            case "192.168.1.22": return DiscoveredSpeaker(host: host, name: "Living room", model: "SP4077")
            case "192.168.1.9": return DiscoveredSpeaker(host: host, name: "Desk", model: "SP4077")
            default: return nil
            }
        }
        discovery.start()
        let finished = await waitUntil { !discovery.isSearching }
        XCTAssertTrue(finished)
        XCTAssertEqual(discovery.speakers.map(\.host), ["192.168.1.9", "192.168.1.22"])
        XCTAssertEqual(discovery.speakers.map(\.name), ["Desk", "Living room"])
    }

    func testIsSearchingWhileLocatorIsOpenAndStopEndsIt() async {
        let discovery = SpeakerDiscovery(locator: NeverEndingLocator()) { _ in nil }
        XCTAssertFalse(discovery.hasSearched)
        discovery.start()
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertTrue(discovery.isSearching)
        XCTAssertTrue(discovery.hasSearched)
        discovery.stop()
        XCTAssertFalse(discovery.isSearching)
        XCTAssertTrue(discovery.hasSearched)
    }

    func testStartIsIdempotentAndRestartAfterStopWorks() async {
        let discovery = SpeakerDiscovery(locator: ScriptedLocator(candidates: ["10.0.0.5"])) { host in
            DiscoveredSpeaker(host: host, name: "Office", model: "SP4077")
        }
        discovery.start()
        discovery.start()
        _ = await waitUntil { !discovery.isSearching }
        XCTAssertEqual(discovery.speakers.count, 1)
        discovery.stop()
        discovery.start()
        _ = await waitUntil { !discovery.isSearching }
        XCTAssertEqual(discovery.speakers.count, 1)
    }

    func testStopDiscardsAConfirmThatWasAlreadyInFlight() async {
        let discovery = SpeakerDiscovery(locator: ScriptedLocator(candidates: ["192.168.1.40"])) { host in
            try? await Task.sleep(for: .milliseconds(150))
            return DiscoveredSpeaker(host: host, name: "Late", model: "SP4077")
        }
        discovery.start()
        try? await Task.sleep(for: .milliseconds(30))
        discovery.stop()
        try? await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(discovery.speakers.isEmpty)
        XCTAssertFalse(discovery.isSearching)
    }

    func testConfirmReadsNameAndModelOverAPI() async {
        let api = FakeAPI()
        api.getResponses = [
            KefPath.deviceName: .array([.object(["type": .string("string_"), "string_": .string("KEF LSX II LT")])]),
            KefPath.modelName: .array([.object(["type": .string("string_"), "string_": .string("SP4077")])]),
        ]
        let speaker = await SpeakerDiscovery.confirm(host: "192.168.1.22", api: api)
        XCTAssertEqual(speaker, DiscoveredSpeaker(host: "192.168.1.22", name: "KEF LSX II LT", model: "SP4077"))
    }

    func testConfirmReturnsNilWhenNameUnreadable() async {
        let api = FakeAPI()
        api.getErrors[KefPath.deviceName] = .transport("refused")
        let speaker = await SpeakerDiscovery.confirm(host: "192.168.1.77", api: api)
        XCTAssertNil(speaker)
    }

    func testConfirmFallsBackWhenModelMissing() async {
        let api = FakeAPI()
        api.getResponses = [
            KefPath.deviceName: .array([.object(["type": .string("string_"), "string_": .string("Kitchen")])]),
        ]
        api.getErrors[KefPath.modelName] = .invalidPath(KefPath.modelName)
        let speaker = await SpeakerDiscovery.confirm(host: "192.168.1.30", api: api)
        XCTAssertEqual(speaker, DiscoveredSpeaker(host: "192.168.1.30", name: "Kitchen", model: "KEF"))
    }
}

import Network

final class DottedQuadTests: XCTestCase {
    func testDottedQuadHasNoInterfaceSuffix() {
        let address = IPv4Address("192.168.1.22")!
        XCTAssertEqual(BonjourSpeakerLocator.dottedQuad(address), "192.168.1.22")
        XCTAssertFalse(BonjourSpeakerLocator.dottedQuad(address).contains("%"))
    }
}
