import Foundation
import KefKit
import os

/// What Roon shows in Settings → Extensions.
public struct RoonExtensionInfo: Sendable {
    public var extensionID: String
    public var displayName: String
    public var displayVersion: String
    public var publisher: String
    public var email: String

    public init(extensionID: String, displayName: String, displayVersion: String, publisher: String, email: String) {
        self.extensionID = extensionID
        self.displayName = displayName
        self.displayVersion = displayVersion
        self.publisher = publisher
        self.email = email
    }

    public static func kefNow(version: String) -> RoonExtensionInfo {
        RoonExtensionInfo(extensionID: "tech.voska.kefnow", displayName: "KEF Now", displayVersion: version,
                          publisher: "Filip Voska", email: "noreply@local")
    }

    /// The `registry:1/register` body. `token` is the one saved for this Core, if any.
    func registration(token: String?) -> JSONValue {
        var body: [String: JSONValue] = [
            "extension_id": .string(extensionID),
            "display_name": .string(displayName),
            "display_version": .string(displayVersion),
            "publisher": .string(publisher),
            "email": .string(email),
            "required_services": .array([.string(RoonSession.transportService)]),
            "optional_services": .array([]),
            "provided_services": .array([.string("com.roonlabs.ping:1")]),
        ]
        if let token { body["token"] = .string(token) }
        return .object(body)
    }
}

/// Pairing tokens, one per Core id. The Core hands one out when the user enables the
/// extension; presenting it later skips the approval step.
public protocol RoonTokenStore: Sendable {
    func token(forCore id: String) -> String?
    func save(token: String, forCore id: String)
}

public final class UserDefaultsRoonTokenStore: RoonTokenStore, @unchecked Sendable {
    private let defaults: UserDefaults
    private let key: String

    public init(defaults: UserDefaults = .standard, key: String = "roonTokens") {
        self.defaults = defaults
        self.key = key
    }

    public func token(forCore id: String) -> String? {
        (defaults.dictionary(forKey: key) as? [String: String])?[id]
    }

    public func save(token: String, forCore id: String) {
        var tokens = (defaults.dictionary(forKey: key) as? [String: String]) ?? [:]
        tokens[id] = token
        defaults.set(tokens, forKey: key)
    }
}

public final class InMemoryRoonTokenStore: RoonTokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var tokens: [String: String]

    public init(tokens: [String: String] = [:]) { self.tokens = tokens }

    public func token(forCore id: String) -> String? {
        lock.lock(); defer { lock.unlock() }
        return tokens[id]
    }

    public func save(token: String, forCore id: String) {
        lock.lock(); defer { lock.unlock() }
        tokens[id] = token
    }

    public var all: [String: String] {
        lock.lock(); defer { lock.unlock() }
        return tokens
    }
}

public enum RoonEvent: Equatable, Sendable {
    /// No Core answered discovery yet.
    case searching
    case connecting(String)
    /// The register request is outstanding: the user has to enable the extension in Roon.
    case awaitingApproval(String)
    case registered(RoonCore)
    /// The full zone list (`Subscribed`).
    case zones(RoonZoneList)
    /// A `Changed` body, to be applied with `RoonZoneList.apply(changed:)`.
    case zonesChanged(JSONValue)
    case disconnected(String)
}

/// Discover → connect → register → subscribe to zones, forever, with the same
/// backoff as `EventLoop`. One session serves one Core at a time; `control` acts on
/// the live connection.
public actor RoonSession {
    public static let transportService = "com.roonlabs.transport:2"

    private let extensionInfo: RoonExtensionInfo
    private let tokens: RoonTokenStore
    private let locator: RoonCoreLocator
    private let socketFactory: MooSocketFactory
    private let approvalGrace: Duration
    private let discoveryRetry: Duration
    private let discoveryTimeout: Duration
    private let watchdog: Duration
    private let sleep: @Sendable (Duration) async -> Void
    private var connection: MooConnection?
    private let log = Logger(subsystem: "tech.voska.kefnow", category: "roon")

    public init(extension: RoonExtensionInfo,
                tokens: RoonTokenStore,
                locator: RoonCoreLocator = SoodLocator(),
                socketFactory: @escaping MooSocketFactory = { WebSocketMooSocket(url: $0) },
                approvalGrace: Duration = .seconds(1.5),
                discoveryRetry: Duration = .seconds(10),
                discoveryTimeout: Duration = .seconds(2),
                watchdog: Duration = .seconds(45),
                sleep: @escaping @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }) {
        self.extensionInfo = `extension`
        self.tokens = tokens
        self.locator = locator
        self.socketFactory = socketFactory
        self.approvalGrace = approvalGrace
        self.discoveryRetry = discoveryRetry
        self.discoveryTimeout = discoveryTimeout
        self.watchdog = watchdog
        self.sleep = sleep
    }

    /// Runs until the stream is cancelled. `manualAddress` (`host[:port]`) skips discovery.
    public nonisolated func events(manualAddress: String?) -> AsyncStream<RoonEvent> {
        AsyncStream { continuation in
            let task = Task { [self] in
                await self.run(manualAddress: manualAddress, emit: { continuation.yield($0) })
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// `transport:2/control` on the live connection. Throws `MooError.notConnected`
    /// or `MooError.rejected(status)`.
    public func control(zoneID: String, command: String) async throws {
        try await transport("control", json: .object([
            "zone_or_output_id": .string(zoneID),
            "control": .string(command),
        ]))
    }

    /// `transport:2/seek` to an absolute position in seconds.
    public func seek(zoneID: String, toSeconds seconds: Int) async throws {
        try await transport("seek", json: .object([
            "zone_or_output_id": .string(zoneID),
            "how": .string("absolute"),
            "seconds": .number(Double(seconds)),
        ]))
    }

    private func transport(_ method: String, json: JSONValue) async throws {
        guard let connection, await connection.isOpen else { throw MooError.notConnected }
        let reply = try await connection.requestComplete("\(Self.transportService)/\(method)", json: json)
        guard reply.name == "Success" else { throw MooError.rejected(reply.name) }
    }

    // MARK: Loop

    private func run(manualAddress: String?, emit: @escaping @Sendable (RoonEvent) -> Void) async {
        var backoff = 1
        while !Task.isCancelled {
            guard let endpoint = await findEndpoint(manualAddress: manualAddress, emit: emit) else { return }
            emit(.connecting(endpoint.host))
            let reason = await serve(endpoint: endpoint, emit: emit)
            connection = nil
            if Task.isCancelled { return }
            emit(.disconnected(reason))
            await sleep(.seconds(backoff))
            backoff = min(backoff * 2, 15)
        }
    }

    /// The manual endpoint, or the first Core that answers discovery. Emits
    /// `.searching` and retries until something answers or the task is cancelled.
    private func findEndpoint(manualAddress: String?, emit: @escaping @Sendable (RoonEvent) -> Void) async -> RoonCoreEndpoint? {
        if let manualAddress, let manual = RoonCoreEndpoint.manual(manualAddress) { return manual }
        while !Task.isCancelled {
            let found = await locator.locate(timeout: discoveryTimeout)
            if let first = found.first { return first }
            emit(.searching)
            await sleep(discoveryRetry)
        }
        return nil
    }

    /// One connection's lifetime. Returns the reason it ended.
    private func serve(endpoint: RoonCoreEndpoint, emit: @escaping @Sendable (RoonEvent) -> Void) async -> String {
        let connection = MooConnection(socket: socketFactory(endpoint.webSocketURL), watchdog: watchdog)
        do {
            try await connection.start()
        } catch {
            return "connect failed: \(error)"
        }
        self.connection = connection
        defer { Task { await connection.close(reason: "session ended") } }

        // 1. Who is this?
        guard let info = try? await connection.requestComplete("com.roonlabs.registry:1/info"),
              info.name == "Success", let coreID = info.jsonBody?["core_id"].stringValue else {
            return await connection.closeReason ?? "no answer to registry info"
        }
        let coreName = info.jsonBody?["display_name"].stringValue ?? endpoint.name ?? endpoint.host
        let version = info.jsonBody?["display_version"].stringValue ?? endpoint.version ?? ""

        // 2. Register; without a saved token this waits for the user to enable us in Roon.
        let registerStream = await connection.request("com.roonlabs.registry:1/register",
                                                      json: extensionInfo.registration(token: tokens.token(forCore: coreID)))
        var iterator = registerStream.makeAsyncIterator()
        let grace = Task { [approvalGrace, sleep] in
            await sleep(approvalGrace)
            if !Task.isCancelled { emit(.awaitingApproval(coreName)) }
        }
        // No pings arrive before the user enables the extension, so silence is not a fault here.
        await connection.setWatchdog(enabled: false)
        guard let registered = await iterator.next() else {
            grace.cancel()
            return await connection.closeReason ?? "connection closed before registration"
        }
        grace.cancel()
        await connection.setWatchdog(enabled: true)
        guard registered.name == "Registered" else {
            return "registration refused: \(registered.name)"
        }
        if let token = registered.jsonBody?["token"].stringValue {
            tokens.save(token: token, forCore: coreID)
        }
        let core = RoonCore(id: coreID, name: coreName, version: version, httpBase: endpoint.httpBase)
        emit(.registered(core))
        // Anything further on the register request (an unregistration) ends this connection.
        let unregisterWatch = Task {
            if await iterator.next() != nil {
                await connection.close(reason: "unregistered by the core")
            }
        }
        defer { unregisterWatch.cancel() }

        // 3. Zones, until the connection dies.
        let zoneStream = await connection.request("\(Self.transportService)/subscribe_zones",
                                                  json: .object(["subscription_key": .number(0)]))
        for await message in zoneStream {
            switch message.name {
            case "Subscribed":
                emit(.zones(RoonZoneList(subscribed: message.jsonBody ?? .null)))
            case "Changed":
                if let body = message.jsonBody { emit(.zonesChanged(body)) }
            default:
                log.info("subscribe_zones: \(message.name, privacy: .public)")
                if message.verb == .complete { return "zone subscription ended: \(message.name)" }
            }
        }
        return await connection.closeReason ?? "connection closed"
    }
}
