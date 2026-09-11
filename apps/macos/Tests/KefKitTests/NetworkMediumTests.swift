import XCTest
@testable import KefKit

final class NetworkMediumTests: XCTestCase {
    func testWiredUpIsEthernet() throws {
        let json = try JSONValue.parse(fixture("network-info-wired"))
        XCTAssertEqual(NetworkMedium(networkInfo: json[0]), .ethernet)
    }

    func testWirelessUpAndWiredDownIsWiFi() throws {
        let json = try JSONValue.parse(Data(#"""
        {"type":"networkInfo","networkInfo":{"state":"up",
          "wired":{"name":"eth0","state":"down","cableConnected":false},
          "wireless":{"name":"wlan0","state":"up","ssid":"Home"}}}
        """#.utf8))
        XCTAssertEqual(NetworkMedium(networkInfo: json), .wifi)
    }

    func testWiredWinsWhenBothUp() throws {
        let json = try JSONValue.parse(Data(#"""
        {"type":"networkInfo","networkInfo":{"wired":{"state":"up"},"wireless":{"state":"up"}}}
        """#.utf8))
        XCTAssertEqual(NetworkMedium(networkInfo: json), .ethernet)
    }

    func testNeitherUpOrMissingIsUnknown() throws {
        let down = try JSONValue.parse(Data(#"{"networkInfo":{"wired":{"state":"down"},"wireless":{"state":"down"}}}"#.utf8))
        XCTAssertEqual(NetworkMedium(networkInfo: down), .unknown)
        XCTAssertEqual(NetworkMedium(networkInfo: .object([:])), .unknown)
    }

    func testDisplayNames() {
        XCTAssertEqual(NetworkMedium.ethernet.displayName, "Ethernet")
        XCTAssertEqual(NetworkMedium.wifi.displayName, "Wi-Fi")
        XCTAssertEqual(NetworkMedium.unknown.displayName, "Network")
    }
}
