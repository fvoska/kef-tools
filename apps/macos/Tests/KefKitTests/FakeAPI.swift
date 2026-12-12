import Foundation
@testable import KefKit

// `NSLock.lock()`/`unlock()` are marked unavailable from async contexts on
// this toolchain; routing through a plain (non-async) helper keeps the
// mutual-exclusion pattern given in the brief without that warning.
extension NSLock {
    func withLockUnchecked<T>(_ body: () throws -> T) rethrows -> T {
        lock()
        defer { unlock() }
        return try body()
    }
}

final class FakeAPI: SpeakerAPI, @unchecked Sendable {
    private let lock = NSLock()

    var getResponses: [String: JSONValue] = [:]
    var getErrors: [String: KefError] = [:]
    private(set) var getCalls: [String] = []

    private(set) var setCalls: [(path: String, roles: String, value: JSONValue)] = []
    var setError: KefError?

    var subscribeResults: [Result<String, KefError>] = [.success("{q1}")]
    private(set) var subscribeCount = 0

    var pollResults: [Result<[PollItem], KefError>] = []
    private(set) var pollRequests: [String] = []

    func getData(path: String) async throws -> JSONValue {
        try lock.withLockUnchecked {
            getCalls.append(path)
            if let error = getErrors[path] { throw error }
            return getResponses[path] ?? .array([.object([:])])
        }
    }

    func setData(path: String, roles: String, value: JSONValue) async throws {
        try lock.withLockUnchecked {
            setCalls.append((path, roles, value))
            if let setError { throw setError }
        }
    }

    func subscribe(paths: [String]) async throws -> String {
        let result = lock.withLockUnchecked { () -> Result<String, KefError> in
            subscribeCount += 1
            return subscribeResults.count > 1 ? subscribeResults.removeFirst() : subscribeResults[0]
        }
        return try result.get()
    }

    func poll(queueId: String, timeout: Int) async throws -> [PollItem] {
        let next = lock.withLockUnchecked { () -> Result<[PollItem], KefError>? in
            pollRequests.append(queueId)
            return pollResults.isEmpty ? nil : pollResults.removeFirst()
        }
        guard let next else {
            // Nothing scripted: behave like a quiet speaker until the loop is cancelled.
            try await Task.sleep(for: .seconds(3600))
            return []
        }
        return try next.get()
    }
}

func waitUntil(timeout: TimeInterval = 2, _ condition: @escaping @MainActor @Sendable () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if await MainActor.run(body: condition) { return true }
        try? await Task.sleep(for: .milliseconds(10))
    }
    return await MainActor.run(body: condition)
}
