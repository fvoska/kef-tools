import XCTest
@testable import KefKit

// Records `sleep(seconds:)` calls from a `@Sendable async` closure. A plain
// `var` captured and mutated by such a closure is flagged by strict
// concurrency checking even when a lock guards it by hand; a small
// `@unchecked Sendable` recorder (the same pattern `FakeAPI` uses) avoids
// that without changing what the tests assert.
private final class SleepRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private(set) var values: [Int] = []

    func record(_ seconds: Int) {
        lock.withLockUnchecked { values.append(seconds) }
    }
}

final class EventLoopTests: XCTestCase {
    func testSubscribesThenEmitsConnectedAndItems() async throws {
        let api = FakeAPI()
        let item = PollItem(path: KefPath.volume, itemType: "update", value: .i32(42))
        api.pollResults = [.success([]), .success([item])]
        let loop = EventLoop(api: api, pollTimeout: 10, sleep: { _ in })

        var received: [EventLoopEvent] = []
        for await event in loop.events() {
            received.append(event)
            if received.count == 2 { break }
        }
        XCTAssertEqual(received, [.connected, .items([item])])
        XCTAssertEqual(api.pollRequests.first, "{q1}")
    }

    func testPollFailureResubscribesWithBackoffAndReconnects() async throws {
        let api = FakeAPI()
        api.subscribeResults = [.success("{q1}"), .success("{q2}")]
        api.pollResults = [.failure(.http(status: 500, body: "gone")), .success([])]
        let sleepRecorder = SleepRecorder()
        let loop = EventLoop(api: api, pollTimeout: 10, sleep: { seconds in
            sleepRecorder.record(seconds)
        })

        var received: [EventLoopEvent] = []
        for await event in loop.events() {
            received.append(event)
            if received.count == 3 { break }
        }
        XCTAssertEqual(received[0], .connected)
        if case .disconnected = received[1] {} else { XCTFail("expected disconnected, got \(received[1])") }
        XCTAssertEqual(received[2], .connected)
        XCTAssertEqual(api.subscribeCount, 2)
        XCTAssertEqual(api.pollRequests.first, "{q1}")
        XCTAssertTrue(api.pollRequests.dropFirst().allSatisfy { $0 == "{q2}" }, "\(api.pollRequests)")
        XCTAssertEqual(sleepRecorder.values, [1])
    }

    func testBackoffDoublesAndCapsAt15() async throws {
        let api = FakeAPI()
        api.subscribeResults = [
            .failure(.transport("down")), .failure(.transport("down")), .failure(.transport("down")),
            .failure(.transport("down")), .failure(.transport("down")), .failure(.transport("down")),
            .success("{q}"),
        ]
        let sleepRecorder = SleepRecorder()
        let loop = EventLoop(api: api, pollTimeout: 10, sleep: { seconds in
            sleepRecorder.record(seconds)
        })
        for await event in loop.events() {
            if event == .connected { break }
        }
        XCTAssertEqual(sleepRecorder.values, [1, 2, 4, 8, 15, 15])
    }

    func testCancellationEndsStream() async throws {
        let api = FakeAPI()
        let loop = EventLoop(api: api, sleep: { _ in })
        let task = Task {
            var count = 0
            for await _ in loop.events() { count += 1 }
            return count
        }
        try await Task.sleep(for: .milliseconds(100))
        task.cancel()
        let count = await task.value
        XCTAssertEqual(count, 1) // only .connected before the quiet poll was cancelled
    }
}
