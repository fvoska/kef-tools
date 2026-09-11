import XCTest
@testable import KefKit

final class JSONValueTests: XCTestCase {
    func testParsesVolumeEnvelope() throws {
        let json = try JSONValue.parse(fixture("volume"))
        XCTAssertEqual(json[0]["type"].stringValue, "i32_")
        XCTAssertEqual(json[0]["i32_"].intValue, 30)
        XCTAssertTrue(json[0]["missing"].isNull)
        XCTAssertTrue(json[5].isNull)
    }

    func testParsesBoolAndString() throws {
        let json = try JSONValue.parse(Data(#"[{"type":"bool_","bool_":false},{"string_":"KEF LSX II LT"}]"#.utf8))
        XCTAssertEqual(json[0]["bool_"].boolValue, false)
        XCTAssertNil(json[0]["bool_"].intValue)
        XCTAssertEqual(json[1]["string_"].stringValue, "KEF LSX II LT")
    }

    func testParsesTopLevelStringFragment() throws {
        let json = try JSONValue.parse(Data(#""{eb808ddc-3d52-4382-93e1-cbd6652d74b8}""#.utf8))
        XCTAssertEqual(json.stringValue, "{eb808ddc-3d52-4382-93e1-cbd6652d74b8}")
    }

    func testLargeIntegerRoundTrips() throws {
        let json = try JSONValue.parse(Data(#"{"i64_":1789111456295}"#.utf8))
        XCTAssertEqual(json["i64_"].intValue, 1_789_111_456_295)
    }

    func testEncodesIntegralNumbersWithoutDecimalPoint() throws {
        let data = try JSONValue.i32(30).encoded()
        let text = String(decoding: data, as: UTF8.self)
        XCTAssertTrue(text.contains(#""i32_":30"#), text)
        XCTAssertFalse(text.contains("30.0"), text)
    }

    func testEnvelopeBuilders() {
        XCTAssertEqual(JSONValue.i32(7), .object(["type": .string("i32_"), "i32_": .number(7)]))
        XCTAssertEqual(JSONValue.boolEnvelope(true), .object(["type": .string("bool_"), "bool_": .bool(true)]))
        XCTAssertEqual(JSONValue.control("pause"), .object(["control": .string("pause")]))
    }

    func testEqualityBetweenParsedAndBuilt() throws {
        let parsed = try JSONValue.parse(Data(#"{"type":"i32_","i32_":30}"#.utf8))
        XCTAssertEqual(parsed, JSONValue.i32(30))
    }
}
