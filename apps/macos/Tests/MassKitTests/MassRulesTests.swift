import XCTest
import KefKit
@testable import MassKit

func fixture(_ name: String) throws -> JSONValue {
    let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"),
                            "missing fixture \(name).json")
    return try JSONValue.parse(Data(contentsOf: url))
}

func nowPlaying(_ name: String) throws -> NowPlaying {
    NowPlayingParser.parse(try fixture(name))
}

func player(_ id: String, name: String? = nil, type: String = "player", state: String = "idle",
            ip: String = "192.168.1.50", available: Bool = true, hidden: Bool = false) -> JSONValue {
    .object([
        "player_id": .string(id), "type": .string(type), "name": .string(name ?? id),
        "available": .bool(available), "hide_in_ui": .bool(hidden), "playback_state": .string(state),
        "device_info": .object(["identifiers": .object(["ip_address": .string(ip)])]),
    ])
}

final class MassRulesTests: XCTestCase {
    func testURLCheck() {
        XCTAssertTrue(MassRules.isValidURL("http://192.168.1.84:8095"))
        XCTAssertTrue(MassRules.isValidURL("https://mass.local"))
        XCTAssertFalse(MassRules.isValidURL("http://192.168.1.84:8095/api"))
        XCTAssertFalse(MassRules.isValidURL("http://user:pw@host"))
        XCTAssertFalse(MassRules.isValidURL("file:///etc/passwd"))
        XCTAssertFalse(MassRules.isValidURL("http://host:70000"))
        XCTAssertEqual(MassRules.normalizedURL(" http://mass.local:8095// "), "http://mass.local:8095")
    }

    func testMatchPlayerByIP() {
        var players = [player("ap1", type: "protocol", ip: "192.168.1.22"),
                       player("merged", ip: "192.168.1.22"),
                       player("other", state: "playing", ip: "192.168.1.30")]
        XCTAssertEqual(MassRules.matchPlayer(.array(players), host: "192.168.1.22")?.id, "merged")
        players[0] = player("ap1", type: "protocol", state: "playing", ip: "192.168.1.22")
        XCTAssertEqual(MassRules.matchPlayer(.array(players), host: "192.168.1.22"),
                       MassPlayer(id: "ap1", name: "ap1", state: "playing"))
        XCTAssertNil(MassRules.matchPlayer(.array(players), host: "192.168.1.99"))
        XCTAssertNil(MassRules.matchPlayer(.string("nope"), host: "192.168.1.22"))
    }

    func testPlayerOptionsAndPick() {
        let players: JSONValue = .array([
            player("roam", name: "Roam"),
            player("kef", name: "KEF LSX II LT", ip: "192.168.1.22"),
            player("ap_kef", name: "KEF (AirPlay)", type: "protocol", ip: "192.168.1.22"),
            player("move", name: "Move", hidden: true),
            player("denon", name: "Denon", available: false),
        ])
        XCTAssertEqual(MassRules.playerOptions(players, host: "192.168.1.22").map { [$0.id, "\($0.matches)"] },
                       [["kef", "true"], ["roam", "false"]])
        XCTAssertEqual(MassRules.pickPlayer(players, host: "192.168.1.22", chosenID: "")?.id, "kef")
        XCTAssertEqual(MassRules.pickPlayer(players, host: "192.168.1.22", chosenID: "roam")?.id, "roam")
        XCTAssertNil(MassRules.pickPlayer(players, host: "192.168.1.22", chosenID: "gone"))
        XCTAssertNil(MassRules.pickPlayer(players, host: "192.168.1.22", chosenID: "denon"))
    }

    func testHomeAssistantTokenIsRecognised() {
        func jwt(_ claims: [String: Any]) -> String {
            let data = try! JSONSerialization.data(withJSONObject: claims)
            let body = data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
            return "e30.\(body).sig"
        }
        XCTAssertTrue(MassRules.isHomeAssistantToken(jwt(["iss": "c19a", "iat": 1, "exp": 2])))
        XCTAssertFalse(MassRules.isHomeAssistantToken(jwt(["sub": "u", "jti": "t", "username": "me", "role": "admin",
                                                           "iss": "music-assistant", "iat": 1, "exp": 2])))
        XCTAssertFalse(MassRules.isHomeAssistantToken("not-a-jwt"))
        XCTAssertFalse(MassRules.isHomeAssistantToken("a.!!!.c"))
    }

    func testSenderTakesAirPlayTransportOnlyWhilePlayingOrPaused() throws {
        let wifi = PhysicalSource(raw: "wifi")
        let airplay = try nowPlaying("player-data-airplay")
        let cast = try nowPlaying("player-data-googlecast")
        let usb = try nowPlaying("player-data-usb")
        XCTAssertTrue(MassRules.senderTakesTransport(source: wifi, nowPlaying: airplay, senderState: "playing"))
        XCTAssertTrue(MassRules.senderTakesTransport(source: wifi, nowPlaying: airplay, senderState: "paused"))
        XCTAssertFalse(MassRules.senderTakesTransport(source: wifi, nowPlaying: airplay, senderState: "idle"))
        // Cast passes the speaker's controls on to the sender itself.
        XCTAssertFalse(MassRules.senderTakesTransport(source: wifi, nowPlaying: cast, senderState: "playing"))
        XCTAssertFalse(MassRules.senderTakesTransport(source: PhysicalSource(raw: "usb"), nowPlaying: usb,
                                                      senderState: "playing"))
    }
}
