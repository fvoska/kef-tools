import Foundation
import Network
import Observation

public struct DiscoveredMass: Identifiable, Equatable, Sendable {
    public let url: String
    public let name: String
    public var id: String { url }

    public init(url: String, name: String) {
        self.url = url
        self.name = name
    }
}

/// Finds Music Assistant servers: Bonjour `_mass._tcp`. The TXT record's `base_url` is the
/// address; without one, the service is resolved to IPv4 and port. Runs for a few seconds.
@MainActor
@Observable
public final class MassDiscovery {
    public private(set) var servers: [DiscoveredMass] = []
    public private(set) var isSearching = false
    public private(set) var hasSearched = false

    @ObservationIgnored private var browser: NWBrowser?
    @ObservationIgnored private var stopTask: Task<Void, Never>?
    @ObservationIgnored private var resolving = Set<String>()

    public init() {}

    public func start(duration: Duration = .seconds(4)) {
        stop()
        servers = []
        resolving = []
        isSearching = true
        hasSearched = true
        let parameters = NWParameters.tcp
        parameters.includePeerToPeer = true
        let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_mass._tcp", domain: nil), using: parameters)
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            Task { @MainActor in self?.handle(results) }
        }
        browser.stateUpdateHandler = { [weak self] state in
            if case .failed = state { Task { @MainActor in self?.stop() } }
        }
        browser.start(queue: .main)
        self.browser = browser
        stopTask = Task { [weak self] in
            try? await Task.sleep(for: duration)
            guard !Task.isCancelled else { return }
            self?.stop()
        }
    }

    public func stop() {
        browser?.cancel()
        browser = nil
        stopTask?.cancel()
        stopTask = nil
        isSearching = false
    }

    private func handle(_ results: Set<NWBrowser.Result>) {
        for result in results {
            guard case .service(let service, _, _, _) = result.endpoint, !resolving.contains(service) else { continue }
            resolving.insert(service)
            var txt: [String: String] = [:]
            if case .bonjour(let record) = result.metadata { txt = record.dictionary }
            let name = String((txt["name"] ?? "Music Assistant").prefix(80))
            let baseURL = MassRules.normalizedURL(txt["base_url"] ?? "")
            if MassRules.isValidURL(baseURL) {
                add(DiscoveredMass(url: baseURL, name: name))
                continue
            }
            Self.resolve(result.endpoint) { [weak self] url in
                guard let url else { return }
                Task { @MainActor in self?.add(DiscoveredMass(url: url, name: name)) }
            }
        }
    }

    private func add(_ server: DiscoveredMass) {
        guard !servers.contains(where: { $0.url == server.url }) else { return }
        servers.append(server)
        servers.sort { $0.name.localizedCompare($1.name) == .orderedAscending }
    }

    /// `http://<ipv4>:<port>` of a Bonjour service, from a short TCP connection.
    private static func resolve(_ endpoint: NWEndpoint, completion: @escaping @Sendable (String?) -> Void) {
        let parameters = NWParameters.tcp
        if let ip = parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options {
            ip.version = .v4
        }
        let connection = NWConnection(to: endpoint, using: parameters)
        let queue = DispatchQueue(label: "tech.voska.kefnow.mass-resolve")
        nonisolated(unsafe) var finished = false
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready:
                guard !finished else { return }
                finished = true
                if case .hostPort(let host, let port)? = connection.currentPath?.remoteEndpoint,
                   case .ipv4(let address) = host {
                    let quad = address.rawValue.map(String.init).joined(separator: ".")
                    completion("http://\(quad):\(port.rawValue)")
                } else {
                    completion(nil)
                }
                connection.cancel()
            case .failed, .cancelled:
                guard !finished else { return }
                finished = true
                completion(nil)
            default:
                break
            }
        }
        connection.start(queue: queue)
    }
}
