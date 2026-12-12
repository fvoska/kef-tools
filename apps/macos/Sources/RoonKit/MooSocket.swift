import Foundation

public enum MooError: Error, Equatable {
    case closed(String)
    case timeout
    case notConnected
    case sendFailed(String)
    /// The Core answered a request with a status other than `Success`.
    case rejected(String)
}

/// A framed, bidirectional byte channel to a Core. `WebSocketMooSocket` is the real
/// one; tests inject a scripted fake.
public protocol MooSocket: Sendable {
    func connect() async throws
    func send(_ data: Data) async throws
    /// One inbound frame. Throws once the socket is closed.
    func receive() async throws -> Data
    func close()
}

public typealias MooSocketFactory = @Sendable (URL) -> MooSocket

/// `ws://<host>:<port>/api` over `URLSessionWebSocketTask`. Frames go out as binary,
/// like the reference client; inbound text and binary frames are treated alike.
public final class WebSocketMooSocket: MooSocket, @unchecked Sendable {
    private let task: URLSessionWebSocketTask

    public init(url: URL, session: URLSession = .shared) {
        task = session.webSocketTask(with: url)
    }

    /// Resumes the task and waits for the first pong, which only arrives once the
    /// handshake is done; a refused connection surfaces here as an error.
    public func connect() async throws {
        task.resume()
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            task.sendPing { error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume()
                }
            }
        }
    }

    public func send(_ data: Data) async throws {
        try await task.send(.data(data))
    }

    public func receive() async throws -> Data {
        switch try await task.receive() {
        case .data(let data): return data
        case .string(let text): return Data(text.utf8)
        @unknown default: return Data()
        }
    }

    public func close() {
        task.cancel(with: .goingAway, reason: nil)
    }
}
