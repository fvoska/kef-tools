import Foundation
import Network
import Observation

public struct DiscoveredSpeaker: Identifiable, Equatable, Sendable {
    public let host: String
    public let name: String
    public let model: String

    public var id: String { host }

    public init(host: String, name: String, model: String) {
        self.host = host
        self.name = name
        self.model = model
    }
}

/// Yields candidate IPv4 hosts that might be KEF speakers. Ends when the search ends.
public protocol SpeakerLocator: Sendable {
    func hosts() -> AsyncStream<String>
}

public typealias SpeakerConfirmer = @Sendable (String) async -> DiscoveredSpeaker?

/// Finds KEF speakers on the LAN: candidates from a locator, each confirmed over the HTTP API.
@MainActor
@Observable
public final class SpeakerDiscovery {
    public private(set) var speakers: [DiscoveredSpeaker] = []
    public private(set) var isSearching = false

    @ObservationIgnored private let locator: SpeakerLocator
    @ObservationIgnored private let confirmer: SpeakerConfirmer
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var generation = 0

    public init(locator: SpeakerLocator = BonjourSpeakerLocator(),
                confirm: @escaping SpeakerConfirmer = { host in
                    await SpeakerDiscovery.confirm(host: host, api: KefClient(host: host))
                }) {
        self.locator = locator
        self.confirmer = confirm
    }

    public func start() {
        guard task == nil else { return }
        generation += 1
        let myGeneration = generation
        isSearching = true
        task = Task { [weak self] in
            guard let self else { return }
            for await host in self.locator.hosts() {
                if Task.isCancelled { break }
                if self.speakers.contains(where: { $0.host == host }) { continue }
                guard let speaker = await self.confirmer(host) else { continue }
                guard !Task.isCancelled, self.generation == myGeneration else { break }
                if !self.speakers.contains(where: { $0.host == speaker.host }) {
                    self.speakers.append(speaker)
                    self.speakers.sort { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
                }
            }
            if self.generation == myGeneration {
                self.isSearching = false
                self.task = nil
            }
        }
    }

    public func stop() {
        generation += 1
        task?.cancel()
        task = nil
        isSearching = false
    }

    /// Reads name and model over the HTTP API. nil when the host does not answer as a KEF speaker.
    public static func confirm(host: String, api: SpeakerAPI) async -> DiscoveredSpeaker? {
        guard let name = (try? await api.getData(path: KefPath.deviceName))?[0]["string_"].stringValue else {
            return nil
        }
        let model = (try? await api.getData(path: KefPath.modelName))?[0]["string_"].stringValue ?? "KEF"
        return DiscoveredSpeaker(host: host, name: name, model: model)
    }
}

/// Browses `_airplay._tcp`, keeps services whose TXT says `manufacturer=KEF`, and
/// resolves each to the peer's IPv4 address with a short TCP connection.
public final class BonjourSpeakerLocator: SpeakerLocator {
    public init() {}

    public func hosts() -> AsyncStream<String> {
        AsyncStream { continuation in
            let queue = DispatchQueue(label: "com.fvoska.kefnow.discovery")
            let parameters = NWParameters.tcp
            parameters.includePeerToPeer = true
            let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_airplay._tcp", domain: nil), using: parameters)
            var resolving = Set<String>() // service names in flight; touched only on `queue`

            browser.browseResultsChangedHandler = { results, _ in
                for result in results {
                    guard case .bonjour(let txt) = result.metadata,
                          txt.dictionary["manufacturer"]?.caseInsensitiveCompare("KEF") == .orderedSame,
                          case .service(let name, _, _, _) = result.endpoint,
                          !resolving.contains(name) else { continue }
                    resolving.insert(name)
                    Self.resolveIPv4(of: result.endpoint, on: queue) { host in
                        if let host { continuation.yield(host) }
                    }
                }
            }
            browser.stateUpdateHandler = { state in
                if case .failed = state { continuation.finish() }
            }
            browser.start(queue: queue)
            continuation.onTermination = { _ in browser.cancel() }
        }
    }

    private static func resolveIPv4(of endpoint: NWEndpoint, on queue: DispatchQueue,
                                    completion: @escaping (String?) -> Void) {
        let connection = NWConnection(to: endpoint, using: .tcp)
        var finished = false
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready:
                guard !finished else { return }
                finished = true
                if case .hostPort(let host, _)? = connection.currentPath?.remoteEndpoint,
                   case .ipv4(let address) = host {
                    completion(address.debugDescription)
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
