import XCTest
import KefKit
@testable import RoonKit

/// A scripted Core built from the 2026-09-15 transcript: answers `info`, `register`
/// (immediately when a token is present, otherwise only after `approve()`), and
/// `subscribe_zones` with the fixture.
final class ScriptedCore: @unchecked Sendable {
    static let coreID = "1ebbcad0-2151-42fa-8bdd-fbab65ed940c"
    static let token = "b95515f8-10cf-42c2-82cf-a6f045b06000"
    let socket = FakeMooSocket()
    private let lock = NSLock()
    private var pendingRegister: Int?
    var acceptTokens = true
    var controlStatus = "Success"

    init(zonesFixture: Data) {
        socket.responder = { [weak self] request in
            guard let self else { return [] }
            switch request.name {
            case "com.roonlabs.registry:1/info":
                return [.complete("Success", id: request.requestID, json: .object([
                    "core_id": .string(Self.coreID), "display_name": .string("nucbuntu"),
                    "display_version": .string("2.71 (build 1683) production"),
                ]))]
            case "com.roonlabs.registry:1/register":
                if self.acceptTokens, request.jsonBody?["token"].stringValue == Self.token {
                    return [self.registered(id: request.requestID)]
                }
                self.lock.lock(); self.pendingRegister = request.requestID; self.lock.unlock()
                return []
            case "com.roonlabs.transport:2/subscribe_zones":
                return [MooMessage(verb: .continue, name: "Subscribed", requestID: request.requestID, body: zonesFixture)]
            case "com.roonlabs.transport:2/control", "com.roonlabs.transport:2/seek":
                return [.complete(self.controlStatus, id: request.requestID)]
            default:
                return [.complete("InvalidRequest", id: request.requestID)]
            }
        }
    }

    func registered(id: Int) -> MooMessage {
        MooMessage(verb: .continue, name: "Registered", requestID: id, body: try! JSONValue.object([
            "core_id": .string(Self.coreID), "display_name": .string("nucbuntu"), "token": .string(Self.token),
            "provided_services": .array([.string("com.roonlabs.transport:2")]), "http_port": .number(9330),
        ]).encoded())
    }

    /// The user clicked Enable in Roon → Settings → Extensions.
    func approve() {
        lock.lock(); let id = pendingRegister; pendingRegister = nil; lock.unlock()
        if let id { socket.push(registered(id: id)) }
    }

    var hasPendingRegister: Bool { lock.lock(); defer { lock.unlock() }; return pendingRegister != nil }
}

struct FixedLocator: RoonCoreLocator {
    var endpoints: [RoonCoreEndpoint]
    let calls = Counter()
    func locate(timeout: Duration) async -> [RoonCoreEndpoint] {
        calls.increment()
        return endpoints
    }
}

final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func increment() { lock.lock(); value += 1; lock.unlock() }
    var count: Int { lock.lock(); defer { lock.unlock() }; return value }
}

final class SleepRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private(set) var durations: [Duration] = []
    func record(_ d: Duration) { lock.lock(); durations.append(d); lock.unlock() }
    var all: [Duration] { lock.lock(); defer { lock.unlock() }; return durations }
}

final class EventCollector: @unchecked Sendable {
    private let lock = NSLock()
    private var events: [RoonEvent] = []
    func add(_ e: RoonEvent) { lock.lock(); events.append(e); lock.unlock() }
    var all: [RoonEvent] { lock.lock(); defer { lock.unlock() }; return events }
}

final class RoonSessionTests: XCTestCase {
    static let endpoint = RoonCoreEndpoint(host: "192.168.1.41", httpPort: 9330, coreID: ScriptedCore.coreID, name: "nucbuntu")

    private func makeSession(core: ScriptedCore, tokens: RoonTokenStore, locator: RoonCoreLocator? = nil,
                             sleeps: SleepRecorder = SleepRecorder(), grace: Duration = .seconds(1)) -> RoonSession {
        RoonSession(extension: .kefNow(version: "0.1.0"), tokens: tokens,
                    locator: locator ?? FixedLocator(endpoints: [Self.endpoint]),
                    socketFactory: { _ in core.socket }, approvalGrace: grace,
                    // Short sleeps (the approval grace) run for real; the long discovery and
                    // backoff waits are recorded and skipped.
                    sleep: { d in
                        sleeps.record(d)
                        if d < .seconds(2) { try? await Task.sleep(for: d) } else { await Task.yield() }
                    })
    }

    private func collect(_ session: RoonSession, manual: String? = nil) -> (EventCollector, Task<Void, Never>) {
        let collector = EventCollector()
        let task = Task {
            for await event in session.events(manualAddress: manual) { collector.add(event) }
        }
        return (collector, task)
    }

    func testTokenPathRegistersAndSubscribes() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let tokens = InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token])
        let session = makeSession(core: core, tokens: tokens)
        let (events, task) = collect(session)
        defer { task.cancel() }

        let subscribed = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        XCTAssertTrue(subscribed)
        let expectedCore = RoonCore(id: ScriptedCore.coreID, name: "nucbuntu", version: "2.71 (build 1683) production",
                                    httpBase: URL(string: "http://192.168.1.41:9330")!)
        XCTAssertEqual(Array(events.all.prefix(2)), [.connecting("192.168.1.41"), .registered(expectedCore)])
        if case .zones(let list) = events.all[2] {
            XCTAssertEqual(list.sorted.map(\.displayName), ["Dining Room", "KEF"])
        } else {
            XCTFail("expected zones, got \(events.all[2])")
        }
        XCTAssertFalse(events.all.contains(.awaitingApproval("nucbuntu")))

        let register = try XCTUnwrap(core.socket.sentRequests.first { $0.name == "com.roonlabs.registry:1/register" })
        XCTAssertEqual(register.jsonBody?["token"].stringValue, ScriptedCore.token)
        XCTAssertEqual(register.jsonBody?["extension_id"].stringValue, "tech.voska.kefnow")
        XCTAssertEqual(register.jsonBody?["display_name"].stringValue, "KEF Now")
        XCTAssertEqual(register.jsonBody?["required_services"], .array([.string("com.roonlabs.transport:2")]))
        XCTAssertEqual(register.jsonBody?["provided_services"], .array([.string("com.roonlabs.ping:1")]))
        let subscribe = try XCTUnwrap(core.socket.sentRequests.first { $0.name == "com.roonlabs.transport:2/subscribe_zones" })
        XCTAssertEqual(subscribe.jsonBody?["subscription_key"].intValue, 0)
    }

    func testNoTokenEmitsAwaitingApprovalThenRegistered() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let tokens = InMemoryRoonTokenStore()
        let session = makeSession(core: core, tokens: tokens, grace: .milliseconds(1))
        let (events, task) = collect(session)
        defer { task.cancel() }

        let waiting = await waitUntil { events.all.contains(.awaitingApproval("nucbuntu")) }
        XCTAssertTrue(waiting)
        XCTAssertTrue(core.hasPendingRegister)
        core.approve()
        let registered = await waitUntil { events.all.contains { if case .registered = $0 { return true }; return false } }
        XCTAssertTrue(registered)
        XCTAssertEqual(tokens.all, [ScriptedCore.coreID: ScriptedCore.token])
    }

    func testChangedEmitsZonesChanged() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]))
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        let subscribeID = core.socket.sentRequests.first { $0.name.hasSuffix("subscribe_zones") }!.requestID
        let body = JSONValue.object(["zones_seek_changed": .array([.object(["zone_id": .string("z"), "seek_position": .number(3)])])])
        core.socket.push(MooMessage(verb: .continue, name: "Changed", requestID: subscribeID, body: try body.encoded()))
        let changed = await waitUntil { events.all.contains(.zonesChanged(body)) }
        XCTAssertTrue(changed)
    }

    func testControlSendsBodyAndSucceeds() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]))
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        try await session.control(zoneID: "z1", command: "playpause")
        let control = try XCTUnwrap(core.socket.sentRequests.first { $0.name == "com.roonlabs.transport:2/control" })
        XCTAssertEqual(control.jsonBody, .object(["zone_or_output_id": .string("z1"), "control": .string("playpause")]))
    }

    func testSeekSendsAbsoluteSeconds() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]))
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        try await session.seek(zoneID: "z1", toSeconds: 95)
        let seek = try XCTUnwrap(core.socket.sentRequests.first { $0.name == "com.roonlabs.transport:2/seek" })
        XCTAssertEqual(seek.jsonBody, .object(["zone_or_output_id": .string("z1"), "how": .string("absolute"), "seconds": .number(95)]))
    }

    func testControlRejectedThrows() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        core.controlStatus = "InvalidRequest"
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]))
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        do {
            try await session.control(zoneID: "z1", command: "next")
            XCTFail("expected rejection")
        } catch let error as MooError {
            XCTAssertEqual(error, .rejected("InvalidRequest"))
        }
    }

    func testControlWithoutConnectionThrows() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore())
        do {
            try await session.control(zoneID: "z1", command: "next")
            XCTFail("expected notConnected")
        } catch let error as MooError {
            XCTAssertEqual(error, .notConnected)
        }
    }

    func testCloseEmitsDisconnectedAndReconnects() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let sleeps = SleepRecorder()
        let locator = FixedLocator(endpoints: [Self.endpoint])
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]),
                                  locator: locator, sleeps: sleeps)
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        core.socket.close()
        let reconnected = await waitUntil { core.socket.connectCount >= 2 }
        XCTAssertTrue(reconnected)
        XCTAssertTrue(events.all.contains { if case .disconnected = $0 { return true }; return false })
        XCTAssertEqual(sleeps.all.first, .seconds(1))
        XCTAssertGreaterThanOrEqual(locator.calls.count, 2)
    }

    func testNoCoreFoundEmitsSearchingAndRetries() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let sleeps = SleepRecorder()
        let locator = FixedLocator(endpoints: [])
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(), locator: locator, sleeps: sleeps)
        let (events, task) = collect(session)
        defer { task.cancel() }
        let searching = await waitUntil { events.all.filter { $0 == .searching }.count >= 3 }
        XCTAssertTrue(searching)
        XCTAssertEqual(sleeps.all.first, .seconds(10))
        XCTAssertEqual(core.socket.connectCount, 0)
    }

    func testManualAddressSkipsLocator() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let locator = FixedLocator(endpoints: [])
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]),
                                  locator: locator)
        let (events, task) = collect(session, manual: "10.0.0.9:9331")
        defer { task.cancel() }
        let connected = await waitUntil { events.all.contains { if case .registered = $0 { return true }; return false } }
        XCTAssertTrue(connected)
        XCTAssertEqual(locator.calls.count, 0)
        XCTAssertEqual(events.all.first, .connecting("10.0.0.9"))
        if case .registered(let registered) = events.all[1] {
            XCTAssertEqual(registered.httpBase.absoluteString, "http://10.0.0.9:9331")
        }
    }

    func testPendingApprovalOutlivesWatchdog() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let session = RoonSession(extension: .kefNow(version: "0.1.0"), tokens: InMemoryRoonTokenStore(),
                                  locator: FixedLocator(endpoints: [Self.endpoint]),
                                  socketFactory: { _ in core.socket }, approvalGrace: .milliseconds(1),
                                  watchdog: .milliseconds(30),
                                  sleep: { d in if d < .seconds(2) { try? await Task.sleep(for: d) } else { await Task.yield() } })
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains(.awaitingApproval("nucbuntu")) }
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(core.socket.connectCount, 1, "the pending registration must not be torn down by the watchdog")
        XCTAssertFalse(events.all.contains { if case .disconnected = $0 { return true }; return false })
        core.approve()
        let registered = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        XCTAssertTrue(registered)
    }

    func testUnregisterClosesConnection() async throws {
        let core = ScriptedCore(zonesFixture: try fixture("zones-subscribed"))
        let session = makeSession(core: core, tokens: InMemoryRoonTokenStore(tokens: [ScriptedCore.coreID: ScriptedCore.token]))
        let (events, task) = collect(session)
        defer { task.cancel() }
        _ = await waitUntil { events.all.contains { if case .zones = $0 { return true }; return false } }
        let registerID = core.socket.sentRequests.first { $0.name.hasSuffix("/register") }!.requestID
        core.socket.push(MooMessage(verb: .continue, name: "Unregistered", requestID: registerID))
        let dropped = await waitUntil { events.all.contains(.disconnected("unregistered by the core")) }
        XCTAssertTrue(dropped)
    }
}
