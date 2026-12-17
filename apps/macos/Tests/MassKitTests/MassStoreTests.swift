import XCTest
import KefKit
@testable import MassKit

final class FakeMassAPI: MassAPI, @unchecked Sendable {
    var players: JSONValue = .array([])
    var failure: MassError?
    private(set) var calls: [(command: String, args: [String: JSONValue], token: String)] = []

    func command(_ command: String, args: [String: JSONValue], url: String, token: String) async throws -> JSONValue {
        calls.append((command, args, token))
        if let failure { throw failure }
        return command == "players/all" ? players : .null
    }
}

final class FakeSecrets: SecretStore, @unchecked Sendable {
    var value: String?
    var fails = false

    init(_ value: String? = nil) { self.value = value }

    func read() throws -> String? {
        if fails { throw SecretStoreError(status: -1) }
        return value
    }

    func write(_ value: String) throws {
        if fails { throw SecretStoreError(status: -1) }
        self.value = value
    }

    func delete() throws {
        if fails { throw SecretStoreError(status: -1) }
        value = nil
    }
}

@MainActor
final class MassStoreTests: XCTestCase {
    private let wifi = PhysicalSource(raw: "wifi")

    private func makeStore(api: FakeMassAPI, secrets: FakeSecrets = FakeSecrets("tok")) -> MassStore {
        let store = MassStore(api: api, secrets: secrets)
        store.host = "192.168.1.22"
        store.url = "http://mass.local:8095"
        store.loadToken()
        return store
    }

    func testAirPlayPauseGoesToMusicAssistantWhilePlaying() async throws {
        let api = FakeMassAPI()
        api.players = .array([player("kef", name: "KEF", state: "playing", ip: "192.168.1.22")])
        let store = makeStore(api: api)
        let handled = await store.send(.playPause, source: wifi, nowPlaying: try nowPlaying("player-data-airplay"))
        XCTAssertTrue(handled)
        XCTAssertEqual(api.calls.last?.command, "players/cmd/play_pause")
        XCTAssertEqual(api.calls.last?.args["player_id"], .string("kef"))
        XCTAssertEqual(api.calls.last?.token, "tok")
        XCTAssertEqual(store.status, .ok(playerName: "KEF"))
    }

    func testIdlePlayerLeavesTransportToTheSpeaker() async throws {
        let api = FakeMassAPI()
        api.players = .array([player("kef", state: "idle", ip: "192.168.1.22")])
        let store = makeStore(api: api)
        let handled = await store.send(.next, source: wifi, nowPlaying: try nowPlaying("player-data-airplay"))
        XCTAssertFalse(handled)
        XCTAssertFalse(api.calls.contains { $0.command.hasPrefix("players/cmd/") })
    }

    func testCastIsNotAskedAtAll() async throws {
        let api = FakeMassAPI()
        let store = makeStore(api: api)
        let before = api.calls.count
        let handled = await store.send(.playPause, source: wifi, nowPlaying: try nowPlaying("player-data-googlecast"))
        XCTAssertFalse(handled)
        XCTAssertEqual(api.calls.count, before)
    }

    func testRefusedHomeAssistantTokenIsExplained() async {
        let api = FakeMassAPI()
        api.failure = .http(401)
        let claims = Data(#"{"iss":"x","iat":1,"exp":2}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "=", with: "")
        let store = makeStore(api: api, secrets: FakeSecrets("e30.\(claims).sig"))
        _ = await store.find()
        XCTAssertEqual(store.status, .haToken)
    }

    func testUnreachableAndChosenGone() async {
        let api = FakeMassAPI()
        api.failure = .unreachable("down")
        let store = makeStore(api: api)
        _ = await store.find()
        XCTAssertEqual(store.status, .unreachable)

        api.failure = nil
        api.players = .array([player("kef", ip: "192.168.1.22")])
        store.playerID = "gone"
        _ = await store.find()
        XCTAssertEqual(store.status, .chosenGone)
        XCTAssertEqual(store.players.map(\.id), ["kef"])
    }

    func testTokenLivesInTheSecretStore() {
        let secrets = FakeSecrets()
        let store = MassStore(api: FakeMassAPI(), secrets: secrets)
        store.url = "http://mass.local:8095"
        store.loadToken()
        XCTAssertFalse(store.isConfigured)
        XCTAssertTrue(store.setToken("  new  "))
        XCTAssertEqual(secrets.value, "new")
        XCTAssertTrue(store.isConfigured)
        XCTAssertTrue(store.setToken(""))
        XCTAssertNil(secrets.value)
        XCTAssertFalse(store.isConfigured)
        XCTAssertEqual(store.status, .off)
    }

    func testKeychainFailureIsShown() {
        let secrets = FakeSecrets()
        secrets.fails = true
        let store = MassStore(api: FakeMassAPI(), secrets: secrets)
        store.loadToken()
        XCTAssertEqual(store.status, .keychain)
        XCTAssertFalse(store.setToken("x"))
        XCTAssertFalse(store.hasToken)
    }
}

@MainActor
final class MassQueueTests: XCTestCase {
    private func queueStore(_ api: QueueFakeMassAPI) -> MassStore {
        let store = MassStore(api: api, secrets: FakeSecrets("tok"))
        store.host = "192.168.1.22"
        store.url = "http://mass.local:8095"
        store.loadToken()
        return store
    }

    /// docs/api/senders.md M1: after a pause, MA reports the player and its queue as idle.
    /// M6: play_pause on that idle queue resumes it. So a held track resumes through the queue.
    func testHeldTrackResumesAnIdleQueue() async throws {
        let api = QueueFakeMassAPI()
        api.players = .array([player("kef", name: "KEF", state: "idle", ip: "192.168.1.22")])
        api.queue = .object(["queue_id": .string("q1"), "state": .string("idle"),
                             "current_item": .object(["name": .string("Blur - Barbaric")])])
        let store = queueStore(api)
        let handled = await store.send(.playPause, source: PhysicalSource(raw: "wifi"),
                                       nowPlaying: try nowPlaying("player-data-airplay"), resumesIdle: true)
        XCTAssertTrue(handled)
        XCTAssertEqual(api.calls.last?.command, "player_queues/play_pause")
        XCTAssertEqual(api.calls.last?.args["queue_id"], .string("q1"))
    }

    func testIdleQueueWithoutAHeldTrackLeavesTransportToTheSpeaker() async throws {
        let api = QueueFakeMassAPI()
        api.players = .array([player("kef", name: "KEF", state: "idle", ip: "192.168.1.22")])
        api.queue = .object(["queue_id": .string("q1"), "state": .string("idle"),
                             "current_item": .object(["name": .string("Blur - Barbaric")])])
        let handled = await queueStore(api).send(.playPause, source: PhysicalSource(raw: "wifi"),
                                                 nowPlaying: try nowPlaying("player-data-airplay"))
        XCTAssertFalse(handled)
    }

    func testIdleQueueWithNoItemIsNotResumed() async throws {
        let api = QueueFakeMassAPI()
        api.players = .array([player("kef", name: "KEF", state: "idle", ip: "192.168.1.22")])
        api.queue = .object(["queue_id": .string("q1"), "state": .string("idle")])
        let handled = await queueStore(api).send(.playPause, source: PhysicalSource(raw: "wifi"),
                                                 nowPlaying: try nowPlaying("player-data-airplay"), resumesIdle: true)
        XCTAssertFalse(handled)
    }

    func testFindKeepsWhatThePlayerPlays() async {
        let api = QueueFakeMassAPI()
        var kef = player("kef", name: "KEF", state: "playing", ip: "192.168.1.22")
        if case .object(var fields) = kef {
            fields["current_media"] = .object([
                "title": .string("Barbaric"), "artist": .string("Blur"), "album": .string("The Ballad of Darren"),
                "image_url": .string("http://mass.local:8095/imageproxy/abc?size=512&fmt=jpg"),
            ])
            kef = .object(fields)
        }
        api.players = .array([kef])
        let store = queueStore(api)
        _ = await store.find()
        XCTAssertEqual(store.media, MassMedia(title: "Barbaric", artist: "Blur", album: "The Ballad of Darren",
                                              imageURL: URL(string: "http://mass.local:8095/imageproxy/abc?size=512&fmt=jpg")))

    }

    func testSeekGoesToThePlayerAndMovesThePositionAtOnce() async {
        let api = QueueFakeMassAPI()
        var kef = player("kef", name: "KEF", state: "playing", ip: "192.168.1.22")
        if case .object(var fields) = kef {
            fields["current_media"] = .object(["title": .string("X"), "duration": .number(300),
                                               "elapsed_time": .number(10), "elapsed_time_last_updated": .number(1)])
            kef = .object(fields)
        }
        api.players = .array([kef])
        let store = queueStore(api)
        _ = await store.find()
        let taken = await store.seek(toMs: 120_400, refreshAfter: nil)
        XCTAssertTrue(taken)
        XCTAssertEqual(api.calls.last?.command, "players/cmd/seek")
        XCTAssertEqual(api.calls.last?.args["player_id"], .string("kef"))
        XCTAssertEqual(api.calls.last?.args["position"], .number(120))
        XCTAssertEqual(store.media?.elapsedMs, 120_400)
    }

    func testNoSeekWhileIdle() async {
        let api = QueueFakeMassAPI()
        api.players = .array([player("kef", name: "KEF", state: "idle", ip: "192.168.1.22")])
        let store = queueStore(api)
        _ = await store.find()
        let taken = await store.seek(toMs: 1000, refreshAfter: nil)
        XCTAssertFalse(taken)
        XCTAssertFalse(api.calls.contains { $0.command == "players/cmd/seek" })
    }

    func testWithoutAQueueThePlayerStateAndCommandAreUsed() async throws {
        let api = QueueFakeMassAPI()
        api.players = .array([player("kef", name: "KEF", state: "playing", ip: "192.168.1.22")])
        let store = MassStore(api: api, secrets: FakeSecrets("tok"))
        store.host = "192.168.1.22"
        store.url = "http://mass.local:8095"
        store.loadToken()
        let handled = await store.send(.next, source: PhysicalSource(raw: "wifi"),
                                       nowPlaying: try nowPlaying("player-data-airplay"))
        XCTAssertTrue(handled)
        XCTAssertEqual(api.calls.last?.command, "players/cmd/next")
    }
}

final class QueueFakeMassAPI: MassAPI, @unchecked Sendable {
    var players: JSONValue = .array([])
    var queue: JSONValue = .null
    private(set) var calls: [(command: String, args: [String: JSONValue])] = []

    func command(_ command: String, args: [String: JSONValue], url: String, token: String) async throws -> JSONValue {
        calls.append((command, args))
        switch command {
        case "players/all": return players
        case "player_queues/get_active_queue": return queue
        default: return .null
        }
    }
}
