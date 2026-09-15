import XCTest
import KefKit
@testable import RoonKit

final class MooMessageTests: XCTestCase {
    func testEncodeRequestWithoutBody() {
        let message = MooMessage.request("com.roonlabs.registry:1/info", id: 0)
        XCTAssertEqual(String(decoding: message.encode(), as: UTF8.self),
                       "MOO/1 REQUEST com.roonlabs.registry:1/info\nRequest-Id: 0\n\n")
    }

    func testEncodeRequestWithJSONBody() throws {
        let message = MooMessage.request("com.roonlabs.transport:2/subscribe_zones", id: 2,
                                         json: .object(["subscription_key": .number(0)]))
        let text = String(decoding: message.encode(), as: UTF8.self)
        let body = #"{"subscription_key":0}"#
        XCTAssertEqual(text, "MOO/1 REQUEST com.roonlabs.transport:2/subscribe_zones\nRequest-Id: 2\n"
                       + "Content-Length: \(body.utf8.count)\nContent-Type: application/json\n\n\(body)")
    }

    func testEncodeCompleteWithoutBody() {
        let reply = MooMessage.complete("Success", id: 7)
        XCTAssertEqual(String(decoding: reply.encode(), as: UTF8.self), "MOO/1 COMPLETE Success\nRequest-Id: 7\n\n")
    }

    func testParseCompleteWithJSON() throws {
        let body = #"{"core_id":"1ebbcad0-2151-42fa-8bdd-fbab65ed940c","display_name":"nucbuntu","display_version":"2.71 (build 1683) production"}"#
        let raw = "MOO/1 COMPLETE Success\nRequest-Id: 0\nContent-Length: \(body.utf8.count)\nContent-Type: application/json\n\n\(body)"
        let message = try XCTUnwrap(MooMessage.parse(Data(raw.utf8)))
        XCTAssertEqual(message.verb, .complete)
        XCTAssertEqual(message.name, "Success")
        XCTAssertEqual(message.requestID, 0)
        XCTAssertEqual(message.jsonBody?["display_name"].stringValue, "nucbuntu")
        XCTAssertNil(message.service)
    }

    func testParseContinueRegistered() throws {
        let body = #"{"token":"abc","http_port":9330}"#
        let raw = "MOO/1 CONTINUE Registered\nRequest-Id: 1\nContent-Type: application/json\nContent-Length: \(body.utf8.count)\n\n\(body)"
        let message = try XCTUnwrap(MooMessage.parse(Data(raw.utf8)))
        XCTAssertEqual(message.verb, .continue)
        XCTAssertEqual(message.name, "Registered")
        XCTAssertEqual(message.requestID, 1)
        XCTAssertEqual(message.jsonBody?["http_port"].intValue, 9330)
    }

    func testParseInboundPingRequest() throws {
        let message = try XCTUnwrap(MooMessage.parse(Data("MOO/1 REQUEST com.roonlabs.ping:1/ping\nRequest-Id: 3\n\n".utf8)))
        XCTAssertEqual(message.verb, .request)
        XCTAssertEqual(message.service, "com.roonlabs.ping:1")
        XCTAssertEqual(message.method, "ping")
        XCTAssertEqual(message.requestID, 3)
        XCTAssertNil(message.body)
        XCTAssertNil(message.jsonBody)
    }

    func testParseKeepsExtraHeaders() throws {
        let message = try XCTUnwrap(MooMessage.parse(Data("MOO/1 CONTINUE Changed\nRequest-Id: 2\nLogging: quiet\n\n".utf8)))
        XCTAssertEqual(message.headers["Logging"], "quiet")
    }

    func testParseRejectsMissingRequestID() {
        XCTAssertNil(MooMessage.parse(Data("MOO/1 COMPLETE Success\n\n".utf8)))
    }

    func testParseRejectsContentTypeWithoutLength() {
        XCTAssertNil(MooMessage.parse(Data("MOO/1 COMPLETE Success\nRequest-Id: 0\nContent-Type: application/json\n\n{}".utf8)))
    }

    func testParseRejectsShortBody() {
        XCTAssertNil(MooMessage.parse(Data("MOO/1 COMPLETE Success\nRequest-Id: 0\nContent-Length: 10\nContent-Type: application/json\n\n{}".utf8)))
    }

    func testParseRejectsTrailingDataWithoutLength() {
        XCTAssertNil(MooMessage.parse(Data("MOO/1 COMPLETE Success\nRequest-Id: 0\n\nextra".utf8)))
    }

    func testParseRejectsBadFirstLine() {
        XCTAssertNil(MooMessage.parse(Data("HTTP/1.1 200 OK\nRequest-Id: 0\n\n".utf8)))
        XCTAssertNil(MooMessage.parse(Data()))
    }

    func testEncodeParseRoundTrip() throws {
        let original = MooMessage.request("com.roonlabs.transport:2/control", id: 5,
                                          json: .object(["zone_or_output_id": .string("z1"), "control": .string("playpause")]))
        let parsed = try XCTUnwrap(MooMessage.parse(original.encode()))
        XCTAssertEqual(parsed.verb, .request)
        XCTAssertEqual(parsed.name, original.name)
        XCTAssertEqual(parsed.requestID, 5)
        XCTAssertEqual(parsed.jsonBody, original.jsonBody)
    }
}
