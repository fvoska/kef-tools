import Foundation
import Observation
import KefKit

/// UI-facing Roon state: connection, the zone list, the zone the user picked, and the
/// transport commands for it. Runs a `RoonSession` while active.
@MainActor
@Observable
public final class RoonStore {
    public enum Connection: Equatable {
        case off
        case searching
        case connecting(String)
        case awaitingApproval(String)
        case connected(String)
        case reconnecting(String)
    }

    public private(set) var connection: Connection = .off {
        didSet {
            guard connection != oldValue else { return }
            switch connection {
            case .awaitingApproval, .connected: ActivityLog.shared.info("Roon: \(statusText)")
            case .reconnecting: ActivityLog.shared.warn("Roon: \(statusText)")
            case .off, .searching, .connecting: ActivityLog.shared.info("Roon: \(statusText)")
            }
        }
    }
    public private(set) var core: RoonCore?
    /// Sorted by display name.
    public private(set) var zones: [RoonZone] = []
    /// The zone the user picked; persistence belongs to the caller.
    public var selectedZoneID: String?
    public private(set) var lastError: String? {
        didSet { if let lastError, lastError != oldValue { ActivityLog.shared.error(lastError) } }
    }

    @ObservationIgnored private let session: RoonSession
    @ObservationIgnored private var zoneList = RoonZoneList() {
        didSet { logSelectedZone() }
    }
    @ObservationIgnored private var loggedZone = ""

    /// One line each time the selected zone's state, track or controls change.
    private func logSelectedZone() {
        guard let id = selectedZoneID, let zone = zoneList.byID[id] else { return }
        let line = "\(zone.displayName): \(zone.state) · \(zone.nowPlaying?.title ?? "(no track)")"
            + " · play \(zone.isPlayAllowed ? "yes" : "no"), pause \(zone.isPauseAllowed ? "yes" : "no")"
        guard line != loggedZone else { return }
        loggedZone = line
        ActivityLog.shared.info("Roon zone \(line)")
    }
    @ObservationIgnored private var task: Task<Void, Never>?

    public init(session: RoonSession) {
        self.session = session
    }

    public var isActive: Bool { task != nil }

    /// The selected zone while the Core is connected and lists it; nil otherwise, which
    /// is the signal for the widget to fall back to the speaker's own metadata.
    public var selectedZone: RoonZone? {
        guard case .connected = connection, let selectedZoneID else { return nil }
        // From `zones`, which observation tracks, not from `zoneList`, which it ignores: a zone
        // change (playing → paused) must redraw the widget's button and the menu bar icon.
        return zones.first { $0.id == selectedZoneID }
    }

    public var statusText: String {
        switch connection {
        case .off: return "Off"
        case .searching: return "Searching for a Roon Core…"
        case .connecting(let host): return "Connecting to \(host)…"
        case .awaitingApproval(let name): return "Approve KEF Now in Roon on \(name): Settings → Extensions → Enable"
        case .connected(let name): return "Connected to \(name)"
        case .reconnecting(let reason): return "Reconnecting: \(reason)"
        }
    }

    // MARK: Lifecycle

    public func start(manualAddress: String?) {
        guard task == nil else { return }
        connection = .searching
        task = Task { [weak self, session] in
            for await event in session.events(manualAddress: manualAddress) {
                if Task.isCancelled { break }
                guard let self else { break }
                self.handle(event)
            }
        }
    }

    public func stop() {
        task?.cancel()
        task = nil
        connection = .off
        core = nil
        zoneList = RoonZoneList()
        zones = []
    }

    public func restart(manualAddress: String?) {
        stop()
        start(manualAddress: manualAddress)
    }

    private func handle(_ event: RoonEvent) {
        switch event {
        case .searching:
            connection = .searching
        case .connecting(let host):
            connection = .connecting(host)
        case .awaitingApproval(let name):
            connection = .awaitingApproval(name)
        case .registered(let registered):
            core = registered
            connection = .connected(registered.name)
        case .zones(let list):
            zoneList = list
            zones = list.sorted
        case .zonesChanged(let body):
            zoneList.apply(changed: body)
            zones = zoneList.sorted
        case .disconnected(let reason):
            connection = .reconnecting(reason)
            zoneList = RoonZoneList()
            zones = []
        }
    }

    // MARK: Transport

    public func playPause() async { await control("playpause") }
    public func next() async { await control("next") }
    public func previous() async { await control("previous") }

    /// Jumps to `ms` in the current track. Applied locally at once so the scrubber does
    /// not snap back before the Core's next seek update arrives.
    public func seek(toMs ms: Int) async {
        guard let zone = selectedZone, zone.isSeekAllowed else {
            lastError = "Roon seek failed: no seekable zone"
            return
        }
        let seconds = max(ms, 0) / 1000
        var updated = zone
        updated.nowPlaying?.seekPositionSeconds = seconds
        zoneList.byID[zone.id] = updated
        zones = zoneList.sorted
        do {
            try await session.seek(zoneID: zone.id, toSeconds: seconds)
            lastError = nil
        } catch {
            lastError = "Roon seek failed: \(Self.describe(error))"
        }
    }

    private func control(_ command: String) async {
        guard let zone = selectedZone else {
            lastError = "Roon \(command) failed: no zone available"
            return
        }
        ActivityLog.shared.info("\(command) -> Roon (\(zone.displayName))")
        do {
            try await session.control(zoneID: zone.id, command: command)
            ActivityLog.shared.info("  -> ok")
            lastError = nil
        } catch {
            lastError = "Roon \(command) failed: \(Self.describe(error))"
        }
    }

    private static func describe(_ error: Error) -> String {
        switch error as? MooError {
        case .rejected(let status): return status
        case .notConnected: return "not connected"
        case .closed(let reason): return reason
        default: return String(describing: error)
        }
    }
}
