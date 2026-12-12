import Foundation
import Darwin

/// Roon's discovery protocol: a UDP query to a multicast group, unicast replies
/// with a flat property list. Format verified against `node-roon-api/sood.js`
/// and a live Core (2026-09-15).
public enum Sood {
    public static let port: UInt16 = 9003
    public static let multicastGroup = "239.255.90.90"
    public static let broadcastAddress = "255.255.255.255"
    /// The service id every Roon Core answers to.
    public static let roonServiceID = "00720724-5143-4a9b-abac-0e50cba674bb"

    public struct Message: Equatable, Sendable {
        /// `Q` for a query, `R` for a response.
        public var type: Character
        /// A value is nil when the sender encoded it as null (length 0xFFFF).
        public var props: [String: String?]

        public init(type: Character, props: [String: String?]) {
            self.type = type
            self.props = props
        }

        public subscript(_ key: String) -> String? { props[key] ?? nil }
    }

    /// The query a Core answers. `tid` is echoed back in the response.
    public static func query(tid: String = UUID().uuidString.lowercased()) -> Data {
        encode(type: "Q", props: [("query_service_id", roonServiceID), ("_tid", tid)])
    }

    /// `"SOOD" 0x02 <type>` then, per property, `1 byte name length, name,
    /// 2 bytes big-endian value length, value`.
    public static func encode(type: Character, props: [(String, String?)]) -> Data {
        var data = Data("SOOD".utf8)
        data.append(0x02)
        data.append(contentsOf: String(type).utf8)
        for (name, value) in props {
            let nameBytes = Array(name.utf8)
            data.append(UInt8(truncatingIfNeeded: nameBytes.count))
            data.append(contentsOf: nameBytes)
            if let value {
                let valueBytes = Array(value.utf8)
                data.append(UInt8(valueBytes.count >> 8))
                data.append(UInt8(valueBytes.count & 0xFF))
                data.append(contentsOf: valueBytes)
            } else {
                data.append(0xFF)
                data.append(0xFF)
            }
        }
        return data
    }

    public static func parse(_ data: Data) -> Message? {
        let bytes = [UInt8](data)
        guard bytes.count >= 6, bytes[0..<4].elementsEqual("SOOD".utf8), bytes[4] == 2 else { return nil }
        let type = Character(UnicodeScalar(bytes[5]))
        var props: [String: String?] = [:]
        var pos = 6
        while pos < bytes.count {
            let nameLength = Int(bytes[pos]); pos += 1
            guard nameLength > 0, pos + nameLength <= bytes.count else { return nil }
            let name = String(decoding: bytes[pos..<(pos + nameLength)], as: UTF8.self)
            pos += nameLength
            guard pos + 2 <= bytes.count else { return nil }
            let valueLength = Int(bytes[pos]) << 8 | Int(bytes[pos + 1])
            pos += 2
            if valueLength == 0xFFFF {
                props[name] = .some(nil)
            } else {
                guard pos + valueLength <= bytes.count else { return nil }
                props[name] = String(decoding: bytes[pos..<(pos + valueLength)], as: UTF8.self)
                pos += valueLength
            }
        }
        return Message(type: type, props: props)
    }
}

/// Where a Roon Core's API lives. From discovery (with identity), or typed by the user.
public struct RoonCoreEndpoint: Hashable, Sendable {
    public var host: String
    public var httpPort: Int
    public var coreID: String?
    public var name: String?
    public var version: String?

    public static let defaultPort = 9330

    public init(host: String, httpPort: Int = RoonCoreEndpoint.defaultPort, coreID: String? = nil,
                name: String? = nil, version: String? = nil) {
        self.host = host
        self.httpPort = httpPort
        self.coreID = coreID
        self.name = name
        self.version = version
    }

    /// `"192.168.1.41"` or `"core.local:9331"`; nil for an empty string or a bad port.
    public static func manual(_ address: String) -> RoonCoreEndpoint? {
        let trimmed = address.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        if let colon = trimmed.lastIndex(of: ":"), trimmed.filter({ $0 == ":" }).count == 1 {
            let host = String(trimmed[..<colon])
            guard !host.isEmpty, let port = Int(trimmed[trimmed.index(after: colon)...]), (1...65535).contains(port) else {
                return nil
            }
            return RoonCoreEndpoint(host: host, httpPort: port)
        }
        return RoonCoreEndpoint(host: trimmed)
    }

    /// A discovery reply. `sender` is the UDP source address; `_replyaddr` overrides it.
    public static func from(message: Sood.Message, sender: String) -> RoonCoreEndpoint? {
        guard message.type == "R", message["service_id"] == Sood.roonServiceID,
              let portText = message["http_port"], let port = Int(portText) else { return nil }
        return RoonCoreEndpoint(host: message["_replyaddr"] ?? sender, httpPort: port,
                                coreID: message["unique_id"], name: message["name"],
                                version: message["display_version"])
    }

    public var webSocketURL: URL { URL(string: "ws://\(host):\(httpPort)/api")! }
    public var httpBase: URL { URL(string: "http://\(host):\(httpPort)")! }
}

/// Finds Roon Cores on the LAN. Tests inject a fake.
public protocol RoonCoreLocator: Sendable {
    func locate(timeout: Duration) async -> [RoonCoreEndpoint]
}

/// SOOD over one BSD UDP socket: send the query to the multicast group and to the
/// broadcast address, then read unicast replies until the timeout. Runs blocking
/// socket calls on a detached utility task in 200 ms slices.
public struct SoodLocator: RoonCoreLocator {
    public init() {}

    public func locate(timeout: Duration) async -> [RoonCoreEndpoint] {
        await Task.detached(priority: .utility) {
            Self.blockingLocate(timeout: timeout)
        }.value
    }

    private static func blockingLocate(timeout: Duration) -> [RoonCoreEndpoint] {
        let fd = socket(AF_INET, SOCK_DGRAM, 0)
        guard fd >= 0 else { return [] }
        defer { Darwin.close(fd) }

        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))
        var ttl: UInt8 = 1
        setsockopt(fd, IPPROTO_IP, IP_MULTICAST_TTL, &ttl, socklen_t(MemoryLayout<UInt8>.size))
        var slice = timeval(tv_sec: 0, tv_usec: 200_000)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &slice, socklen_t(MemoryLayout<timeval>.size))

        let query = Sood.query()
        for address in [Sood.multicastGroup, Sood.broadcastAddress] {
            var target = sockaddr_in()
            target.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            target.sin_family = sa_family_t(AF_INET)
            target.sin_port = Sood.port.bigEndian
            target.sin_addr.s_addr = inet_addr(address)
            _ = query.withUnsafeBytes { buffer in
                withUnsafePointer(to: &target) { pointer in
                    pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                        sendto(fd, buffer.baseAddress, buffer.count, 0, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
                    }
                }
            }
        }

        let deadline = ContinuousClock.now + timeout
        var found: [RoonCoreEndpoint] = []
        var seen = Set<String>()
        var buffer = [UInt8](repeating: 0, count: 65535)
        while ContinuousClock.now < deadline, !Task.isCancelled {
            var from = sockaddr_in()
            var fromLength = socklen_t(MemoryLayout<sockaddr_in>.size)
            let received = withUnsafeMutablePointer(to: &from) { pointer in
                pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                    recvfrom(fd, &buffer, buffer.count, 0, sa, &fromLength)
                }
            }
            guard received > 0 else { continue }
            let sender = String(cString: inet_ntoa(from.sin_addr))
            guard let message = Sood.parse(Data(buffer[0..<Int(received)])),
                  let endpoint = RoonCoreEndpoint.from(message: message, sender: sender) else { continue }
            let key = endpoint.coreID ?? "\(endpoint.host):\(endpoint.httpPort)"
            if seen.insert(key).inserted { found.append(endpoint) }
        }
        return found
    }
}
