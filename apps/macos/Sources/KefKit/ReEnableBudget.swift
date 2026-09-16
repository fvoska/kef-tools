import Foundation

/// A rate limit for switching something back on after the system switched it off.
///
/// macOS disables an event tap now and then (a slow callback, some input changes) and the
/// app is expected to enable it again. When the system refuses — the permission is gone —
/// enabling it again on the event path is a loop with the window server in it. The budget
/// puts a ceiling on how often that may happen before the app gives up instead.
public struct ReEnableBudget {
    private let limit: Int
    private let window: TimeInterval
    private var grants: [Date] = []

    public init(limit: Int, window: TimeInterval) {
        self.limit = limit
        self.window = window
    }

    public mutating func allows(at now: Date) -> Bool {
        grants.removeAll { now.timeIntervalSince($0) >= window }
        guard grants.count < limit else { return false }
        grants.append(now)
        return true
    }
}
