import Foundation
import Observation

@MainActor
@Observable
public final class SpeakerStore {
    public enum Connection: Equatable {
        case connecting
        case connected
        case reconnecting(String)
    }

    public private(set) var volume: Int = 0
    public private(set) var maxVolume: Int = 100
    public private(set) var isMuted: Bool = false {
        didSet { if isMuted != oldValue { activity.info("mute: \(isMuted ? "on" : "off")") } }
    }
    public private(set) var source: PhysicalSource = .unknown {
        didSet { if source != oldValue { activity.info("input: \(source.raw)") } }
    }
    public private(set) var networkMedium: NetworkMedium = .unknown
    public private(set) var status: SpeakerStatus = .unknown("") {
        didSet { if status != oldValue { activity.info("status: \(Self.describe(status))") } }
    }
    public private(set) var nowPlaying: NowPlaying = .empty {
        didSet {
            let track = Self.describe(nowPlaying)
            if track != loggedTrack {
                loggedTrack = track
                activity.info("now playing: \(track.isEmpty ? "(nothing)" : track)")
            }
        }
    }
    public private(set) var playTimeMs: Int = 0
    public private(set) var deviceName: String = ""
    public private(set) var connection: Connection = .connecting {
        didSet {
            guard connection != oldValue else { return }
            switch connection {
            case .connecting: activity.info("connection: connecting")
            case .connected: activity.info("connection: connected")
            case .reconnecting(let reason):
                if case .reconnecting = oldValue {
                    activity.info("still unreachable: \(reason)")
                } else {
                    activity.warn("lost the speaker: \(reason)")
                }
            }
        }
    }
    /// True once the first now-playing record arrived; views show a loading placeholder before.
    public private(set) var hasLoadedNowPlaying = false
    public private(set) var lastError: String?
    /// True for `sourceSwitchCooldown` after an input switch. Switching inputs in quick
    /// succession confuses the speaker (reported 2026-09-15), so further switches are refused
    /// and the buttons show as disabled until this clears.
    public private(set) var isSwitchingSource = false

    public let api: SpeakerAPI

    @ObservationIgnored private let loop: EventLoop
    @ObservationIgnored private let coalesceInterval: Duration
    @ObservationIgnored private let echoTTL: TimeInterval
    @ObservationIgnored private let sourceSwitchCooldown: Duration
    @ObservationIgnored private var sourceCooldownTask: Task<Void, Never>?
    @ObservationIgnored private var loopTask: Task<Void, Never>?
    @ObservationIgnored private var pendingVolume: Int?
    @ObservationIgnored private var volumeWriter: Task<Void, Never>?
    @ObservationIgnored private var writerGeneration = 0
    @ObservationIgnored private var expectedEchoes: [String: [(value: JSONValue, at: Date)]] = [:]
    @ObservationIgnored private var reportedInvalidPaths: Set<String> = []
    @ObservationIgnored private let activity: ActivityLog
    @ObservationIgnored private var loggedTrack = ""

    public init(api: SpeakerAPI, coalesceInterval: Duration = .milliseconds(100), echoTTL: TimeInterval = 2,
                sourceSwitchCooldown: Duration = .seconds(2), activity: ActivityLog = .shared) {
        self.api = api
        self.activity = activity
        self.loop = EventLoop(api: api)
        self.coalesceInterval = coalesceInterval
        self.echoTTL = echoTTL
        self.sourceSwitchCooldown = sourceSwitchCooldown
    }

    // MARK: Derived

    public var isStandby: Bool { status == .standby }

    /// Whether a volume write would reach the speaker. In standby it has nothing to turn
    /// down, so the volume hotkeys leave the keys to macOS instead of swallowing them.
    public var acceptsVolumeWrites: Bool { connection == .connected && !isStandby }

    /// Connected and the first now-playing record has arrived.
    public var isReady: Bool { connection == .connected && hasLoadedNowPlaying }

    /// Observed 2026-09-11: while an AirPlay stream plays, the sender (Roon, an Apple device)
    /// owns the mute state and re-asserts it within a second, so unmuting must happen there.
    /// Muting from the speaker side does propagate to the sender.
    public var muteHeldBySource: Bool {
        isMuted && nowPlaying.serviceID == "airplay" && nowPlaying.controls == nil && nowPlaying.state == .playing
    }

    public var muteHint: String? { muteHeldBySource ? "Unmute from the AirPlay source." : nil }

    public var headline: String { nowPlaying.headline(source: source) }

    /// The source label. For the network input the speaker only says `wifi`, so the
    /// actual medium (Ethernet / Wi-Fi, or "Network" when unknown) comes from `network:info`.
    public var sourceDisplayName: String {
        source.kind == .network ? networkMedium.displayName : source.displayName
    }

    /// The inputs offered as buttons: the verified list, plus the active input when the
    /// speaker reports one the list does not know (coaxial or aux on an LS50 Wireless II / LS60).
    public var availableSources: [PhysicalSource] {
        var sources = PhysicalSource.selectable
        if source.isSelectable, !sources.contains(source) { sources.append(source) }
        return sources
    }

    public var sourceLine: String {
        if nowPlaying.isPhysicalInput {
            return nowPlaying.state == .playing ? "Receiving audio" : "Idle"
        }
        return [nowPlaying.serviceName, sourceDisplayName].compactMap { $0 }.joined(separator: " · ")
    }

    // MARK: Lifecycle

    public func start() {
        guard loopTask == nil else { return }
        connection = .connecting
        loopTask = Task { [weak self] in
            guard let self else { return }
            for await event in self.loop.events() {
                if Task.isCancelled { break }
                await self.handle(event)
            }
        }
    }

    public func stop() {
        loopTask?.cancel()
        loopTask = nil
        writerGeneration += 1
        volumeWriter?.cancel()
        volumeWriter = nil
        sourceCooldownTask?.cancel()
        sourceCooldownTask = nil
        isSwitchingSource = false
    }

    private func handle(_ event: EventLoopEvent) async {
        switch event {
        case .connected:
            connection = .connected
            await refreshAll()
        case .disconnected(let reason):
            connection = .reconnecting(reason)
        case .items(let items):
            items.forEach(apply)
        }
    }

    /// Fetches every subscribed path once and feeds it through `apply`.
    public func refreshAll() async {
        for path in EventLoop.subscribedPaths {
            do {
                let json = try await api.getData(path: path)
                apply(PollItem(path: path, itemType: "update", value: json[0]))
            } catch let error as KefError {
                switch error {
                case .invalidPath:
                    if !reportedInvalidPaths.contains(path) {
                        reportedInvalidPaths.insert(path)
                        activity.warn("path not on this firmware: \(path)")
                    }
                case .transport(let detail):
                    connection = .reconnecting(detail)
                    return
                default:
                    activity.warn("read \(path) failed: \(String(describing: error))")
                }
            } catch {
                activity.warn("read \(path) failed: \(String(describing: error))")
            }
        }
    }

    // MARK: Applying speaker state

    public func apply(_ item: PollItem) {
        if consumeEcho(path: item.path, value: item.value) { return }
        switch item.path {
        case KefPath.volume:
            if let v = item.value["i32_"].intValue { volume = v }
        case KefPath.mute:
            if let m = item.value["bool_"].boolValue { isMuted = m }
        case KefPath.maximumVolume:
            if let m = item.value["i32_"].intValue, m > 0 { maxVolume = m }
        case KefPath.physicalSource:
            if let s = item.value["kefPhysicalSource"].stringValue { source = PhysicalSource(raw: s) }
        case KefPath.speakerStatus:
            status = SpeakerStatus(raw: item.value["kefSpeakerStatus"].stringValue)
        case KefPath.deviceName:
            if let n = item.value["string_"].stringValue { deviceName = n }
        case KefPath.playerData:
            nowPlaying = NowPlayingParser.parse(item.value)
            hasLoadedNowPlaying = true
        case KefPath.playTime:
            if let t = item.value["i64_"].intValue { playTimeMs = t }
        case KefPath.networkInfo:
            networkMedium = NetworkMedium(networkInfo: item.value)
        default:
            break
        }
    }

    /// Tracks every outstanding self-write per path (not just the last one), so an
    /// echo of a superseded write doesn't get misread as a genuine remote change.
    /// Expired entries are pruned on every check.
    private func consumeEcho(path: String, value: JSONValue) -> Bool {
        guard var pending = expectedEchoes[path] else { return false }
        let now = Date()
        pending.removeAll { now.timeIntervalSince($0.at) > echoTTL }
        defer { expectedEchoes[path] = pending.isEmpty ? nil : pending }
        guard let index = pending.firstIndex(where: { $0.value == value }) else { return false }
        pending.remove(at: index)
        return true
    }

    // MARK: Writes

    public func setVolume(_ value: Int) {
        let clamped = min(max(value, 0), maxVolume)
        volume = clamped
        pendingVolume = clamped
        guard volumeWriter == nil else { return }
        writerGeneration += 1
        let generation = writerGeneration
        volumeWriter = Task { [weak self] in
            guard let self else { return }
            while !Task.isCancelled, self.writerGeneration == generation, let next = self.pendingVolume {
                self.pendingVolume = nil
                let ok = await self.write(path: KefPath.volume, roles: "value", value: .i32(next))
                guard !Task.isCancelled, self.writerGeneration == generation else { break }
                if !ok { await self.revertVolume() }
                guard !Task.isCancelled, self.writerGeneration == generation else { break }
                try? await Task.sleep(for: self.coalesceInterval)
            }
            // Only the writer that is still current may clear the field: a stale
            // writer resuming after `stop()` (or after a newer writer replaced it)
            // must not clobber a live writer's task reference.
            if self.writerGeneration == generation {
                self.volumeWriter = nil
            }
        }
    }

    public func toggleMute() async {
        let target = !isMuted
        isMuted = target
        let ok = await write(path: KefPath.mute, roles: "value", value: .boolEnvelope(target))
        if !ok { isMuted = !target }
    }

    /// Sources that list their controls (Google Cast) accept `pause`. AirPlay lists none and
    /// rejects `pause` with "Control is not supported" (observed, firmware 2.1.86); the KEF app's
    /// pause on AirPlay ends the stream, which is `stop` here. Resume happens at the source.
    public func playPause() async {
        let command = nowPlaying.controls == nil ? "stop" : "pause"
        _ = await write(path: KefPath.playerControl, roles: "activate", value: .control(command))
    }
    public func next() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("next")) }
    public func previous() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("previous")) }

    /// Standby ↔ on, the way the KEF Connect app does it: power on by writing
    /// `speakerStatus = powerOn`, power off by selecting the `standby` source.
    /// The new status arrives through the event queue.
    public func togglePower() async {
        if isStandby {
            _ = await write(path: KefPath.speakerStatus, roles: "value",
                            value: .object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("powerOn")]),
                            trackEcho: false)
        } else {
            _ = await write(path: KefPath.physicalSource, roles: "value",
                            value: .object(["type": .string("kefPhysicalSource"), "kefPhysicalSource": .string("standby")]),
                            trackEcho: false)
        }
    }

    /// Switches the speaker to `target` (observed 2026-09-15, firmware 2.1.86: the new value
    /// echoes at once, and selecting an input while in standby also wakes the speaker, its
    /// status flipping to `powerOn` a few seconds later). Not applied optimistically: the
    /// echo IS the state change, as with power.
    /// Refused while `isSwitchingSource`; a successful write starts that cooldown.
    public func selectSource(_ target: PhysicalSource) async {
        guard target != source, !isSwitchingSource else { return }
        let ok = await write(path: KefPath.physicalSource, roles: "value",
                             value: .object(["type": .string("kefPhysicalSource"), "kefPhysicalSource": .string(target.raw)]),
                             trackEcho: false)
        guard ok else { return }
        isSwitchingSource = true
        sourceCooldownTask?.cancel()
        sourceCooldownTask = Task { [weak self] in
            try? await Task.sleep(for: self?.sourceSwitchCooldown ?? .zero)
            guard let self, !Task.isCancelled else { return }
            self.isSwitchingSource = false
            self.sourceCooldownTask = nil
        }
    }

    /// Records the expected echo, performs the write, and reports failure.
    /// `trackEcho` is false for writes that are not applied optimistically (power, source):
    /// their echo IS the state change the store is waiting for.
    private func write(path: String, roles: String, value: JSONValue, trackEcho: Bool = true) async -> Bool {
        if roles == "value", trackEcho { expectedEchoes[path, default: []].append((value, Date())) }
        // Volume drags and held keys write many times a second: only failures are logged.
        let quiet = path == KefPath.volume
        let what = "\(path) \(roles) \(Self.compact(value))"
        if !quiet { activity.info("write \(what)") }
        do {
            try await api.setData(path: path, roles: roles, value: value)
            lastError = nil
            if !quiet { activity.info("  -> ok") }
            return true
        } catch {
            if roles == "value" { discardExpectedEcho(path: path, value: value) }
            lastError = "Write to \(path) failed: \(String(describing: error))"
            activity.error("write \(what) failed: \(String(describing: error))")
            return false
        }
    }

    /// Removes one outstanding echo entry for a write that failed, so its
    /// (never-arriving) echo doesn't linger and mask a later, unrelated update.
    private func discardExpectedEcho(path: String, value: JSONValue) {
        guard var pending = expectedEchoes[path] else { return }
        if let index = pending.firstIndex(where: { $0.value == value }) {
            pending.remove(at: index)
        }
        expectedEchoes[path] = pending.isEmpty ? nil : pending
    }

    // MARK: Log text

    static func compact(_ value: JSONValue) -> String {
        guard let data = try? value.encoded() else { return String(describing: value) }
        return String(decoding: data, as: UTF8.self)
    }

    static func describe(_ status: SpeakerStatus) -> String {
        switch status {
        case .powerOn: return "powerOn"
        case .standby: return "standby"
        case .unknown(let raw): return raw.isEmpty ? "unknown" : raw
        }
    }

    /// state · service · title · artist, as in the Omarchy log.
    static func describe(_ nowPlaying: NowPlaying) -> String {
        let state: String
        switch nowPlaying.state {
        case .playing: state = "playing"
        case .paused: state = "paused"
        case .stopped: state = "stopped"
        case .unknown(let raw): state = raw
        }
        return [state, nowPlaying.serviceName ?? nowPlaying.serviceID, nowPlaying.title, nowPlaying.artist]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func revertVolume() async {
        guard let json = try? await api.getData(path: KefPath.volume), let v = json[0]["i32_"].intValue else { return }
        volume = v
    }
}
