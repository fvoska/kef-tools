import XCTest
import KefKit
@testable import RoonKit

final class MooConnectionTests: XCTestCase {
    func testRequestIDsIncrementAndFramesAreSent() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket)
        try await connection.start()
        _ = await connection.request("com.roonlabs.registry:1/info")
        _ = await connection.request("com.roonlabs.registry:1/register", json: .object(["extension_id": .string("x")]))
        let sent = await waitUntil { socket.sentRequests.count == 2 }
        XCTAssertTrue(sent)
        XCTAssertEqual(socket.sentRequests.map(\.requestID), [0, 1])
        XCTAssertEqual(socket.sentRequests[1].jsonBody?["extension_id"].stringValue, "x")
    }

    func testResponseRoutedToRequestStreamAndCompletes() async throws {
        let socket = FakeMooSocket()
        socket.responder = { request in
            [.complete("Success", id: request.requestID, json: .object(["core_id": .string("c1")]))]
        }
        let connection = MooConnection(socket: socket)
        try await connection.start()
        var received: [MooMessage] = []
        for await message in await connection.request("com.roonlabs.registry:1/info") {
            received.append(message)
        }
        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?.jsonBody?["core_id"].stringValue, "c1")
    }

    func testRequestCompleteSkipsContinues() async throws {
        let socket = FakeMooSocket()
        socket.responder = { request in
            [.init(verb: .continue, name: "Progress", requestID: request.requestID),
             .complete("Success", id: request.requestID)]
        }
        let connection = MooConnection(socket: socket)
        try await connection.start()
        let final = try await connection.requestComplete("x/y")
        XCTAssertEqual(final.name, "Success")
    }

    func testContinueKeepsStreamOpen() async throws {
        let socket = FakeMooSocket()
        socket.responder = { request in
            [.init(verb: .continue, name: "Subscribed", requestID: request.requestID, body: Data("{}".utf8))]
        }
        let connection = MooConnection(socket: socket)
        try await connection.start()
        let stream = await connection.request("com.roonlabs.transport:2/subscribe_zones")
        var iterator = stream.makeAsyncIterator()
        let first = await iterator.next()
        XCTAssertEqual(first?.name, "Subscribed")
        socket.push(.init(verb: .continue, name: "Changed", requestID: 0, body: Data("{}".utf8)))
        let second = await iterator.next()
        XCTAssertEqual(second?.name, "Changed")
        await connection.close()
        let end = await iterator.next()
        XCTAssertNil(end)
    }

    func testInboundPingAnswered() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket)
        try await connection.start()
        socket.push(.request("com.roonlabs.ping:1/ping", id: 4))
        let answered = await waitUntil { socket.sentReplies.count == 1 }
        XCTAssertTrue(answered)
        XCTAssertEqual(socket.sentReplies.first, .complete("Success", id: 4))
    }

    func testUnknownInboundRequestGetsInvalidRequest() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket)
        try await connection.start()
        socket.push(.request("com.roonlabs.pairing:1/subscribe_pairing", id: 9, json: .object(["subscription_key": .string("2")])))
        let answered = await waitUntil { socket.sentReplies.count == 1 }
        XCTAssertTrue(answered)
        XCTAssertEqual(socket.sentReplies.first?.name, "InvalidRequest")
        XCTAssertEqual(socket.sentReplies.first?.requestID, 9)
        let open = await connection.isOpen
        XCTAssertTrue(open)
    }

    func testSocketCloseFinishesOpenStreams() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket)
        try await connection.start()
        let stream = await connection.request("x/y")
        socket.close() // the core went away
        var messages: [MooMessage] = []
        for await message in stream { messages.append(message) }
        XCTAssertTrue(messages.isEmpty)
        let closed = await waitUntil { await !connection.isOpen }
        XCTAssertTrue(closed)
        let reason = await connection.closeReason
        XCTAssertNotNil(reason)
    }

    func testMalformedFrameClosesConnection() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket)
        try await connection.start()
        socket.push(MooMessage(verb: .complete, name: "Success", requestID: 0)) // fine
        // Inject raw garbage by bypassing MooMessage: a frame without Request-Id.
        socket.pushRaw(Data("MOO/1 COMPLETE Success\n\n".utf8))
        let closed = await waitUntil { await !connection.isOpen }
        XCTAssertTrue(closed)
        let reason = await connection.closeReason
        XCTAssertEqual(reason, "malformed frame")
    }

    func testWatchdogClosesSilentSocket() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket, watchdog: .milliseconds(50))
        try await connection.start()
        let closed = await waitUntil { await !connection.isOpen }
        XCTAssertTrue(closed)
        XCTAssertTrue(socket.isClosed)
    }

    func testDisabledWatchdogKeepsSilentSocketOpen() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket, watchdog: .milliseconds(30))
        try await connection.start()
        await connection.setWatchdog(enabled: false)
        try await Task.sleep(for: .milliseconds(120))
        let open = await connection.isOpen
        XCTAssertTrue(open)
        await connection.setWatchdog(enabled: true)
        let closed = await waitUntil { await !connection.isOpen }
        XCTAssertTrue(closed)
    }

    func testRequestAfterCloseFinishesImmediately() async throws {
        let socket = FakeMooSocket()
        let connection = MooConnection(socket: socket)
        try await connection.start()
        await connection.close()
        var count = 0
        for await _ in await connection.request("x/y") { count += 1 }
        XCTAssertEqual(count, 0)
        do {
            _ = try await connection.requestComplete("x/y")
            XCTFail("expected a throw")
        } catch let error as MooError {
            XCTAssertEqual(error, .closed("closed"))
        }
    }

    func testConnectFailurePropagates() async {
        let socket = FakeMooSocket()
        socket.connectError = MooError.closed("refused")
        let connection = MooConnection(socket: socket)
        do {
            try await connection.start()
            XCTFail("expected a throw")
        } catch {
            let open = await connection.isOpen
            XCTAssertFalse(open)
        }
    }
}
