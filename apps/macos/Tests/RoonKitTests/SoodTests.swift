import XCTest
@testable import RoonKit

final class SoodTests: XCTestCase {
    /// Builds the bytes a Core sent on 2026-09-15 (property order as observed).
    private func observedResponse() -> Data {
        Sood.encode(type: "R", props: [
            ("name", "nucbuntu"),
            ("display_version", "2.71 (build 1683) production"),
            ("unique_id", "1ebbcad0-2151-42fa-8bdd-fbab65ed940c"),
            ("service_id", Sood.roonServiceID),
            ("tcp_port", "9150"),
            ("http_port", "9330"),
            ("https_port", "55420"),
            ("_tid", "7940fc8f-5ec6-44c1-8a2a-a41f039b8d80"),
        ])
    }

    func testQueryBytes() {
        let data = [UInt8](Sood.query(tid: "abc"))
        XCTAssertEqual(Array(data[0..<6]), Array("SOOD".utf8) + [0x02] + Array("Q".utf8))
        let name = Array("query_service_id".utf8)
        XCTAssertEqual(Int(data[6]), name.count)
        XCTAssertEqual(Array(data[7..<(7 + name.count)]), name)
        let lengthOffset = 7 + name.count
        XCTAssertEqual([data[lengthOffset], data[lengthOffset + 1]], [0x00, UInt8(Sood.roonServiceID.utf8.count)])
        let message = Sood.parse(Data(data))
        XCTAssertEqual(message?.type, "Q")
        XCTAssertEqual(message?["query_service_id"], Sood.roonServiceID)
        XCTAssertEqual(message?["_tid"], "abc")
    }

    func testParseObservedResponse() {
        let message = Sood.parse(observedResponse())
        XCTAssertEqual(message?.type, "R")
        XCTAssertEqual(message?["name"], "nucbuntu")
        XCTAssertEqual(message?["http_port"], "9330")
        XCTAssertEqual(message?["unique_id"], "1ebbcad0-2151-42fa-8bdd-fbab65ed940c")
        XCTAssertEqual(message?.props.count, 8)
    }

    func testParseNullAndEmptyValues() {
        let data = Sood.encode(type: "R", props: [("a", nil), ("b", "")])
        let message = Sood.parse(data)
        XCTAssertEqual(message?.props["a"], .some(nil))
        XCTAssertEqual(message?["b"], "")
    }

    func testParseRejectsTruncatedAndForeign() {
        let data = observedResponse()
        XCTAssertNil(Sood.parse(data.prefix(data.count - 3)))
        XCTAssertNil(Sood.parse(Data("SOOD".utf8)))
        XCTAssertNil(Sood.parse(Data("HELLO\u{02}R".utf8)))
    }

    func testManualEndpointParsing() {
        XCTAssertEqual(RoonCoreEndpoint.manual("192.168.1.41"), RoonCoreEndpoint(host: "192.168.1.41", httpPort: 9330))
        XCTAssertEqual(RoonCoreEndpoint.manual(" core.local:9331 "), RoonCoreEndpoint(host: "core.local", httpPort: 9331))
        XCTAssertNil(RoonCoreEndpoint.manual(""))
        XCTAssertNil(RoonCoreEndpoint.manual("host:notaport"))
        XCTAssertNil(RoonCoreEndpoint.manual(":9330"))
    }

    func testEndpointFromMessage() throws {
        let message = try XCTUnwrap(Sood.parse(observedResponse()))
        let endpoint = try XCTUnwrap(RoonCoreEndpoint.from(message: message, sender: "192.168.1.41"))
        XCTAssertEqual(endpoint.host, "192.168.1.41")
        XCTAssertEqual(endpoint.httpPort, 9330)
        XCTAssertEqual(endpoint.coreID, "1ebbcad0-2151-42fa-8bdd-fbab65ed940c")
        XCTAssertEqual(endpoint.name, "nucbuntu")
        XCTAssertEqual(endpoint.version, "2.71 (build 1683) production")

        var props = message.props
        props["_replyaddr"] = "10.0.0.5"
        let relayed = RoonCoreEndpoint.from(message: Sood.Message(type: "R", props: props), sender: "192.168.1.41")
        XCTAssertEqual(relayed?.host, "10.0.0.5")

        props["service_id"] = "something-else"
        XCTAssertNil(RoonCoreEndpoint.from(message: Sood.Message(type: "R", props: props), sender: "192.168.1.41"))
        XCTAssertNil(RoonCoreEndpoint.from(message: Sood.Message(type: "Q", props: message.props), sender: "192.168.1.41"))
    }

    func testURLs() {
        let endpoint = RoonCoreEndpoint(host: "192.168.1.41", httpPort: 9330)
        XCTAssertEqual(endpoint.webSocketURL.absoluteString, "ws://192.168.1.41:9330/api")
        XCTAssertEqual(endpoint.httpBase.absoluteString, "http://192.168.1.41:9330")
    }
}
