import Foundation

public enum EventLoopEvent: Equatable, Sendable {
    case connected
    case items([PollItem])
    case disconnected(String)
}

/// Subscribe → long-poll → emit, forever. On any failure it emits
/// `.disconnected`, sleeps with backoff (1, 2, 4, 8, 15 s), resubscribes
/// and emits `.connected` again so the consumer can refetch state.
public final class EventLoop: Sendable {
    public static let subscribedPaths: [String] = [
        KefPath.volume,
        KefPath.mute,
        KefPath.physicalSource,
        KefPath.speakerStatus,
        KefPath.maximumVolume,
        KefPath.deviceName,
        KefPath.playerData,
        KefPath.playTime,
        // Accepted by modifyQueue (observed 2026-09-11); whether the speaker pushes an update
        // when the cable state changes is unverified. `refreshAll` re-reads it on every reconnect.
        KefPath.networkInfo,
    ]

    private let api: SpeakerAPI
    private let pollTimeout: Int
    private let sleep: @Sendable (Int) async -> Void

    public init(api: SpeakerAPI, pollTimeout: Int = 10,
                sleep: @escaping @Sendable (Int) async -> Void = { seconds in
                    await EventLoop.defaultSleep(seconds)
                }) {
        self.api = api
        self.pollTimeout = pollTimeout
        self.sleep = sleep
    }

    public static func defaultSleep(_ seconds: Int) async {
        try? await Task.sleep(for: .seconds(seconds))
    }

    public func events() -> AsyncStream<EventLoopEvent> {
        AsyncStream { continuation in
            let task = Task { [api, pollTimeout, sleep] in
                var backoff = 1
                while !Task.isCancelled {
                    do {
                        let queueId = try await api.subscribe(paths: Self.subscribedPaths)
                        continuation.yield(.connected)
                        backoff = 1
                        while !Task.isCancelled {
                            let items = try await api.poll(queueId: queueId, timeout: pollTimeout)
                            if !items.isEmpty { continuation.yield(.items(items)) }
                        }
                    } catch is CancellationError {
                        break
                    } catch {
                        if Task.isCancelled { break }
                        continuation.yield(.disconnected(String(describing: error)))
                        await sleep(backoff)
                        backoff = min(backoff * 2, 15)
                    }
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
