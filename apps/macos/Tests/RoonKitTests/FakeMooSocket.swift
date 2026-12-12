import Foundation
import KefKit
@testable import RoonKit

/// A scripted Core. `responder` answers each request we send (the replies are pushed
/// to the inbound side); `push` injects unsolicited frames such as pings or `Changed`.
final class FakeMooSocket: MooSocket, @unchecked Sendable {
    private let lock = NSLock()
    private var inbound: AsyncStream<Data>.Continuation?
    private var inboundStream: AsyncStream<Data>
    private var iterator: AsyncStream<Data>.Iterator
    private(set) var sent: [MooMessage] = []
    private(set) var connectCount = 0
    private(set) var isClosed = false
    var connectError: Error?
    var responder: (MooMessage) -> [MooMessage] = { _ in [] }
    /// Called on every connect, after the count is bumped.
    var onConnect: (() -> Void)?

    init() {
        let (stream, continuation) = AsyncStream<Data>.makeStream()
        inboundStream = stream
        inbound = continuation
        iterator = stream.makeAsyncIterator()
    }

    func connect() async throws {
        let (error, hook) = locked { () -> (Error?, (() -> Void)?) in
            connectCount += 1
            return (connectError, onConnect)
        }
        if let error { throw error }
        hook?()
    }

    func send(_ data: Data) async throws {
        guard let message = MooMessage.parse(data) else { throw MooError.sendFailed("unparseable frame") }
        let replies = locked { () -> [MooMessage] in
            sent.append(message)
            return message.verb == .request ? responder(message) : []
        }
        for reply in replies { push(reply) }
    }

    /// Plain (non-async) helper: `NSLock.lock()` is unavailable from async contexts.
    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    func receive() async throws -> Data {
        if let data = await iterator.next() { return data }
        throw MooError.closed("fake socket closed")
    }

    func close() {
        lock.lock()
        isClosed = true
        let continuation = inbound
        inbound = nil
        lock.unlock()
        continuation?.finish()
    }

    func push(_ message: MooMessage) { pushRaw(message.encode()) }

    func pushRaw(_ data: Data) {
        lock.lock()
        let continuation = inbound
        lock.unlock()
        continuation?.yield(data)
    }

    var sentRequests: [MooMessage] { lock.lock(); defer { lock.unlock() }; return sent.filter { $0.verb == .request } }
    var sentReplies: [MooMessage] { lock.lock(); defer { lock.unlock() }; return sent.filter { $0.verb != .request } }
}

func waitUntil(timeout: TimeInterval = 2, _ condition: @escaping @Sendable () async -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if await condition() { return true }
        try? await Task.sleep(for: .milliseconds(10))
    }
    return await condition()
}
