import Foundation
import KefKit
import os

/// One MOO conversation with a Core: numbers our requests, routes each response to
/// the stream that asked for it, answers the Core's own requests (ping), and closes
/// the socket when nothing has arrived for `watchdog` (the Core pings every few
/// seconds, so silence means a dead link).
public actor MooConnection {
    private let socket: MooSocket
    private let watchdog: Duration
    private var nextID = 0
    private var pending: [Int: AsyncStream<MooMessage>.Continuation] = [:]
    private var readTask: Task<Void, Never>?
    private var watchdogTask: Task<Void, Never>?
    private var watchdogEnabled = true
    public private(set) var isOpen = false
    public private(set) var closeReason: String?
    private let log = Logger(subsystem: "com.fvoska.kefnow", category: "moo")

    public init(socket: MooSocket, watchdog: Duration = .seconds(45)) {
        self.socket = socket
        self.watchdog = watchdog
    }

    /// Connects and starts reading. Throws if the socket cannot connect.
    public func start() async throws {
        guard !isOpen else { return }
        try await socket.connect()
        isOpen = true
        closeReason = nil
        resetWatchdog()
        readTask = Task { [weak self] in
            guard let self else { return }
            await self.readLoop()
        }
    }

    /// Sends a request and yields every response with its id. The stream finishes on
    /// `COMPLETE`, when the connection closes, or when the send fails.
    public func request(_ name: String, json: JSONValue? = nil) -> AsyncStream<MooMessage> {
        let id = nextID
        nextID += 1
        let (stream, continuation) = AsyncStream<MooMessage>.makeStream()
        guard isOpen else {
            continuation.finish()
            return stream
        }
        pending[id] = continuation
        let frame = MooMessage.request(name, id: id, json: json).encode()
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.socket.send(frame)
            } catch {
                await self.close(reason: "send failed: \(error)")
            }
        }
        return stream
    }

    /// Sends a request that is expected to `COMPLETE` and returns that final message.
    /// Intermediate `CONTINUE` messages are skipped.
    public func requestComplete(_ name: String, json: JSONValue? = nil) async throws -> MooMessage {
        for await message in request(name, json: json) where message.verb == .complete {
            return message
        }
        throw MooError.closed(closeReason ?? "connection closed")
    }

    /// The Core only pings a registered extension, so the silence watchdog is paused
    /// while a first-run registration waits for the user to click Enable in Roon.
    public func setWatchdog(enabled: Bool) {
        watchdogEnabled = enabled
        if enabled {
            if isOpen { resetWatchdog() }
        } else {
            watchdogTask?.cancel()
            watchdogTask = nil
        }
    }

    public func close(reason: String = "closed") {
        guard isOpen else { return }
        isOpen = false
        closeReason = reason
        watchdogTask?.cancel()
        watchdogTask = nil
        readTask?.cancel()
        readTask = nil
        socket.close()
        for continuation in pending.values { continuation.finish() }
        pending.removeAll()
    }

    // MARK: Inbound

    private func readLoop() async {
        while isOpen, !Task.isCancelled {
            let data: Data
            do {
                data = try await socket.receive()
            } catch {
                close(reason: "receive failed: \(error)")
                return
            }
            guard let message = MooMessage.parse(data) else {
                close(reason: "malformed frame")
                return
            }
            resetWatchdog()
            await handle(message)
        }
    }

    private func handle(_ message: MooMessage) async {
        switch message.verb {
        case .request:
            let reply: MooMessage
            if message.name == "com.roonlabs.ping:1/ping" {
                reply = .complete("Success", id: message.requestID)
            } else {
                log.info("unexpected request from core: \(message.name, privacy: .public)")
                reply = .complete("InvalidRequest", id: message.requestID,
                                  json: .object(["error": .string("unknown request: \(message.name)")]))
            }
            do {
                try await socket.send(reply.encode())
            } catch {
                close(reason: "send failed: \(error)")
            }
        case .complete, .continue:
            guard let continuation = pending[message.requestID] else {
                log.info("response for unknown request id \(message.requestID)")
                return
            }
            continuation.yield(message)
            if message.verb == .complete {
                continuation.finish()
                pending[message.requestID] = nil
            }
        }
    }

    private func resetWatchdog() {
        watchdogTask?.cancel()
        guard watchdogEnabled else { return }
        watchdogTask = Task { [weak self, watchdog] in
            try? await Task.sleep(for: watchdog)
            guard !Task.isCancelled, let self else { return }
            await self.close(reason: "no frames from the core for \(watchdog)")
        }
    }
}
