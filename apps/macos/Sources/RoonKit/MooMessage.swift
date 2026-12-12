import Foundation
import KefKit

/// One frame of Roon's MOO protocol, as carried over the Core's WebSocket.
///
/// Wire layout (verified against `@roonlabs/node-roon-api`, 2026-09-15):
///
///     MOO/1 <VERB> <name>\n
///     Request-Id: <n>\n
///     [Content-Length: <bytes>\nContent-Type: application/json\n]
///     \n
///     [body]
///
/// The name of a `REQUEST` is `<service>/<method>` (for example
/// `com.roonlabs.registry:1/info`); the name of a response is a status word
/// such as `Success`, `Registered`, `Subscribed` or `Changed`.
public struct MooMessage: Equatable, Sendable {
    public enum Verb: String, Sendable {
        case request = "REQUEST"
        case complete = "COMPLETE"
        case `continue` = "CONTINUE"
    }

    public var verb: Verb
    public var name: String
    public var requestID: Int
    public var contentType: String?
    public var body: Data?
    /// Headers other than `Request-Id`, `Content-Length` and `Content-Type`.
    public var headers: [String: String]

    public init(verb: Verb, name: String, requestID: Int, body: Data? = nil,
                contentType: String? = nil, headers: [String: String] = [:]) {
        self.verb = verb
        self.name = name
        self.requestID = requestID
        self.body = body
        self.contentType = body == nil ? nil : (contentType ?? "application/json")
        self.headers = headers
    }

    public static func request(_ name: String, id: Int, json: JSONValue? = nil) -> MooMessage {
        MooMessage(verb: .request, name: name, requestID: id, body: json.flatMap { try? $0.encoded() })
    }

    public static func complete(_ name: String, id: Int, json: JSONValue? = nil) -> MooMessage {
        MooMessage(verb: .complete, name: name, requestID: id, body: json.flatMap { try? $0.encoded() })
    }

    /// For requests: the part of the name before the first `/`.
    public var service: String? {
        guard verb == .request, let slash = name.firstIndex(of: "/") else { return nil }
        return String(name[..<slash])
    }

    /// For requests: the part of the name after the first `/`.
    public var method: String? {
        guard verb == .request, let slash = name.firstIndex(of: "/") else { return nil }
        return String(name[name.index(after: slash)...])
    }

    public var jsonBody: JSONValue? {
        guard let body, contentType == "application/json" else { return nil }
        return try? JSONValue.parse(body)
    }

    public func encode() -> Data {
        var header = "MOO/1 \(verb.rawValue) \(name)\nRequest-Id: \(requestID)\n"
        if let body {
            header += "Content-Length: \(body.count)\nContent-Type: \(contentType ?? "application/json")\n"
        }
        for (key, value) in headers.sorted(by: { $0.key < $1.key }) {
            header += "\(key): \(value)\n"
        }
        header += "\n"
        var data = Data(header.utf8)
        if let body { data.append(body) }
        return data
    }

    /// nil for anything the reference parser rejects: a bad first line, a missing
    /// `Request-Id`, `Content-Type` without `Content-Length`, a body shorter than
    /// announced, or trailing bytes after a header block that announces no body.
    public static func parse(_ data: Data) -> MooMessage? {
        let bytes = [UInt8](data)
        guard let blank = terminatorIndex(bytes) else { return nil }
        let headerText = String(decoding: bytes[..<blank], as: UTF8.self)
        var lines = headerText.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard !lines.isEmpty else { return nil }
        let first = lines.removeFirst()
        guard let (verb, name) = parseFirstLine(first) else { return nil }

        var requestID: Int?
        var contentLength: Int?
        var contentType: String?
        var headers: [String: String] = [:]
        for line in lines where !line.isEmpty {
            guard let colon = line.firstIndex(of: ":") else { return nil }
            let key = String(line[..<colon])
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            switch key {
            case "Request-Id": requestID = Int(value)
            case "Content-Length": contentLength = Int(value)
            case "Content-Type": contentType = value
            default: headers[key] = value
            }
        }
        guard let requestID else { return nil }

        let bodyStart = blank + 2
        var body: Data?
        if let contentLength {
            guard contentType != nil || contentLength == 0 else { return nil }
            guard bytes.count - bodyStart >= contentLength else { return nil }
            if contentLength > 0 {
                body = Data(bytes[bodyStart..<(bodyStart + contentLength)])
            }
        } else {
            guard contentType == nil, bodyStart == bytes.count else { return nil }
        }
        return MooMessage(verb: verb, name: name, requestID: requestID, body: body,
                          contentType: body == nil ? nil : contentType, headers: headers)
    }

    /// Index of the `\n` that ends the last header line (the next byte is the blank line's `\n`).
    private static func terminatorIndex(_ bytes: [UInt8]) -> Int? {
        var i = 0
        while i + 1 < bytes.count {
            if bytes[i] == 0x0A, bytes[i + 1] == 0x0A { return i }
            i += 1
        }
        return nil
    }

    private static func parseFirstLine(_ line: String) -> (Verb, String)? {
        let parts = line.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].hasPrefix("MOO/"), let verb = Verb(rawValue: String(parts[1])),
              !parts[2].isEmpty else { return nil }
        return (verb, String(parts[2]))
    }
}
