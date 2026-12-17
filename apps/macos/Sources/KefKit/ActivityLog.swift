import Foundation
import os

/// What KEF Now did and what the speaker (and Roon, Music Assistant) answered: the newest
/// `limit` lines, kept across restarts once `attach(file:)` names a file. The same log as the
/// Omarchy plugin's `kef-now.log`, line for line in format:
///
///     2026-12-14 09:50:27.516 info  write player:player/control activate {"control":"stop"}
///
/// Every line also goes to the unified log (subsystem `tech.voska.kefnow`, category `activity`).
/// Never log a token or other secret.
public final class ActivityLog: @unchecked Sendable {
    public enum Level: String, Sendable {
        case info, warn, error
    }

    public static let shared = ActivityLog()

    public let limit: Int
    private let lock = NSLock()
    private var lines: [String] = []
    private var file: URL?
    private var flushPending = false
    private let queue = DispatchQueue(label: "tech.voska.kefnow.activity-log")
    private let flushDelay: TimeInterval
    private let system = Logger(subsystem: "tech.voska.kefnow", category: "activity")
    private static let stampFormat: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
        return f
    }()

    public init(limit: Int = 2000, flushDelay: TimeInterval = 1) {
        self.limit = limit
        self.flushDelay = flushDelay
    }

    /// `~/Library/Logs/KEF Now/kef-now.log`.
    public static var defaultFile: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/KEF Now", isDirectory: true)
            .appendingPathComponent("kef-now.log")
    }

    public var fileURL: URL? {
        lock.withLock { file }
    }

    /// Keeps the log in `url` from now on: earlier lines in the file come first, then what
    /// was logged before this call.
    public func attach(file url: URL) {
        let previous = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        let old = previous.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
        lock.withLock {
            file = url
            lines = Array((old + lines).suffix(limit))
        }
        flush()
    }

    /// One line; newlines in `message` are flattened and it is cut at 600 characters.
    public func log(_ level: Level, _ message: String) {
        let text = String(message.replacingOccurrences(of: "\r", with: " ")
            .replacingOccurrences(of: "\n", with: " ").prefix(600))
        let line = "\(Self.stampFormat.string(from: Date())) \(level.rawValue.padding(toLength: 5, withPad: " ", startingAt: 0)) \(text)"
        switch level {
        case .info: system.info("\(text, privacy: .public)")
        case .warn: system.warning("\(text, privacy: .public)")
        case .error: system.error("\(text, privacy: .public)")
        }
        let schedule: Bool = lock.withLock {
            lines.append(line)
            if lines.count > limit { lines.removeFirst(lines.count - limit) }
            guard file != nil, !flushPending else { return false }
            flushPending = true
            return true
        }
        if schedule {
            queue.asyncAfter(deadline: .now() + flushDelay) { [weak self] in self?.writeFile() }
        }
    }

    public func info(_ message: String) { log(.info, message) }
    public func warn(_ message: String) { log(.warn, message) }
    public func error(_ message: String) { log(.error, message) }

    /// The whole log, one line each, ending in a newline.
    public var text: String {
        lock.withLock { lines.isEmpty ? "" : lines.joined(separator: "\n") + "\n" }
    }

    /// Writes the file now and returns once it is on disk.
    public func flush() {
        queue.sync { writeFile() }
    }

    private func writeFile() {
        let (url, body): (URL?, String) = lock.withLock {
            flushPending = false
            return (file, lines.isEmpty ? "" : lines.joined(separator: "\n") + "\n")
        }
        guard let url else { return }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(body.utf8).write(to: url, options: .atomic)
        } catch {
            system.error("could not write \(url.path, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }
}
