import Foundation
import Observation
import os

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
    public private(set) var isMuted: Bool = false
    public private(set) var source: PhysicalSource = .unknown
    public private(set) var status: SpeakerStatus = .unknown("")
    public private(set) var nowPlaying: NowPlaying = .empty
    public private(set) var playTimeMs: Int = 0
    public private(set) var deviceName: String = ""
    public private(set) var connection: Connection = .connecting
    public private(set) var lastError: String?

    public let api: SpeakerAPI

    @ObservationIgnored private let loop: EventLoop
    @ObservationIgnored private let coalesceInterval: Duration
    @ObservationIgnored private let echoTTL: TimeInterval
    @ObservationIgnored private var loopTask: Task<Void, Never>?
    @ObservationIgnored private var pendingVolume: Int?
    @ObservationIgnored private var volumeWriter: Task<Void, Never>?
    @ObservationIgnored private var expectedEchoes: [String: (value: JSONValue, at: Date)] = [:]
    @ObservationIgnored private var reportedInvalidPaths: Set<String> = []
    @ObservationIgnored private let log = Logger(subsystem: "com.fvoska.kefnow", category: "store")

    public init(api: SpeakerAPI, coalesceInterval: Duration = .milliseconds(100), echoTTL: TimeInterval = 2) {
        self.api = api
        self.loop = EventLoop(api: api)
        self.coalesceInterval = coalesceInterval
        self.echoTTL = echoTTL
    }

    // MARK: Derived

    public var isStandby: Bool { status == .standby }

    public var headline: String { nowPlaying.headline(source: source) }

    public var sourceLine: String {
        [nowPlaying.serviceName, source.displayName].compactMap { $0 }.joined(separator: " · ")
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
        volumeWriter?.cancel()
        volumeWriter = nil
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
                        log.error("Path not on this firmware: \(path, privacy: .public)")
                    }
                case .transport(let detail):
                    connection = .reconnecting(detail)
                    return
                default:
                    log.error("getData \(path, privacy: .public) failed: \(String(describing: error), privacy: .public)")
                }
            } catch {
                log.error("getData \(path, privacy: .public) failed: \(String(describing: error), privacy: .public)")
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
        case KefPath.playTime:
            if let t = item.value["i64_"].intValue { playTimeMs = t }
        default:
            break
        }
    }

    private func consumeEcho(path: String, value: JSONValue) -> Bool {
        guard let expected = expectedEchoes[path] else { return false }
        if Date().timeIntervalSince(expected.at) > echoTTL {
            expectedEchoes[path] = nil
            return false
        }
        guard expected.value == value else { return false }
        expectedEchoes[path] = nil
        return true
    }

    // MARK: Writes

    public func setVolume(_ value: Int) {
        let clamped = min(max(value, 0), maxVolume)
        volume = clamped
        pendingVolume = clamped
        guard volumeWriter == nil else { return }
        volumeWriter = Task { [weak self] in
            guard let self else { return }
            while let next = self.pendingVolume, !Task.isCancelled {
                self.pendingVolume = nil
                let ok = await self.write(path: KefPath.volume, roles: "value", value: .i32(next))
                if !ok { await self.revertVolume() }
                try? await Task.sleep(for: self.coalesceInterval)
            }
            self.volumeWriter = nil
        }
    }

    public func toggleMute() async {
        let target = !isMuted
        isMuted = target
        let ok = await write(path: KefPath.mute, roles: "value", value: .boolEnvelope(target))
        if !ok { isMuted = !target }
    }

    public func playPause() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("pause")) }
    public func next() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("next")) }
    public func previous() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("previous")) }

    /// Records the expected echo, performs the write, and reports failure.
    private func write(path: String, roles: String, value: JSONValue) async -> Bool {
        if roles == "value" { expectedEchoes[path] = (value, Date()) }
        do {
            try await api.setData(path: path, roles: roles, value: value)
            lastError = nil
            return true
        } catch {
            expectedEchoes[path] = nil
            lastError = "Write to \(path) failed: \(String(describing: error))"
            log.error("\(self.lastError ?? "", privacy: .public)")
            return false
        }
    }

    private func revertVolume() async {
        guard let json = try? await api.getData(path: KefPath.volume), let v = json[0]["i32_"].intValue else { return }
        volume = v
    }
}
