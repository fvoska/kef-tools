import XCTest
@testable import KefKit

final class KefClientTests: XCTestCase {
    var client: KefClient!

    override func setUp() {
        StubURLProtocol.reset()
        client = KefClient(host: "192.168.1.22", configuration: StubURLProtocol.makeSession())
    }

    func testGetDataBuildsQueryAndReturnsArray() async throws {
        StubURLProtocol.handler = { _ in (200, Data(#"[{"type":"i32_","i32_":30}]"#.utf8)) }
        let json = try await client.getData(path: "player:volume")
        XCTAssertEqual(json[0]["i32_"].intValue, 30)
        let req = StubURLProtocol.requests[0]
        XCTAssertEqual(req.httpMethod, "GET")
        let comps = URLComponents(url: req.url!, resolvingAgainstBaseURL: false)!
        XCTAssertEqual(comps.host, "192.168.1.22")
        XCTAssertEqual(comps.port, 80)
        XCTAssertEqual(comps.path, "/api/getData")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "path" })?.value, "player:volume")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "roles" })?.value, "value")
    }

    func testSetDataPostsJSONBody() async throws {
        StubURLProtocol.handler = { _ in (200, Data("true".utf8)) }
        try await client.setData(path: "player:volume", roles: "value", value: .i32(45))
        let req = StubURLProtocol.requests[0]
        XCTAssertEqual(req.httpMethod, "POST")
        XCTAssertEqual(req.url?.path, "/api/setData")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try JSONValue.parse(req.capturedBody())
        XCTAssertEqual(body["path"].stringValue, "player:volume")
        XCTAssertEqual(body["roles"].stringValue, "value")
        XCTAssertEqual(body["value"], .i32(45))
    }

    func testInvalidPathBecomesTypedError() async {
        StubURLProtocol.handler = { _ in
            (500, Data(#"{"error":{"name":"CMAbstractWorker::invalidPath","message":"Node at path 'player:source' does not exist"}}"#.utf8))
        }
        do {
            _ = try await client.getData(path: "player:source")
            XCTFail("expected throw")
        } catch let error as KefError {
            XCTAssertEqual(error, .invalidPath("player:source"))
        } catch {
            XCTFail("wrong error \(error)")
        }
    }

    func testOtherHTTPErrorsKeepStatusAndBody() async {
        StubURLProtocol.handler = { _ in (503, Data("busy".utf8)) }
        do {
            _ = try await client.getData(path: "player:volume")
            XCTFail("expected throw")
        } catch let error as KefError {
            XCTAssertEqual(error, .http(status: 503, body: "busy"))
        } catch {
            XCTFail("wrong error \(error)")
        }
    }

    func testTransportFailureIsWrapped() async {
        StubURLProtocol.handler = { _ in throw URLError(.cannotConnectToHost) }
        do {
            _ = try await client.getData(path: "player:volume")
            XCTFail("expected throw")
        } catch let error as KefError {
            if case .transport = error {} else { XCTFail("wrong case \(error)") }
        } catch {
            XCTFail("wrong error \(error)")
        }
    }

    func testSubscribePostsPathsAndReturnsQueueIdWithBraces() async throws {
        StubURLProtocol.handler = { _ in (200, Data(#""{eb808ddc-3d52-4382-93e1-cbd6652d74b8}""#.utf8)) }
        let id = try await client.subscribe(paths: ["player:volume", "settings:/mediaPlayer/mute"])
        XCTAssertEqual(id, "{eb808ddc-3d52-4382-93e1-cbd6652d74b8}")
        let req = StubURLProtocol.requests[0]
        XCTAssertEqual(req.url?.path, "/api/event/modifyQueue")
        let body = try JSONValue.parse(req.capturedBody())
        XCTAssertEqual(body["subscribe"][0]["path"].stringValue, "player:volume")
        XCTAssertEqual(body["subscribe"][0]["type"].stringValue, "itemWithValue")
        XCTAssertEqual(body["subscribe"][1]["path"].stringValue, "settings:/mediaPlayer/mute")
        if case .array(let unsub) = body["unsubscribe"] { XCTAssertTrue(unsub.isEmpty) } else { XCTFail("unsubscribe missing") }
    }

    func testPollPassesQueueIdAndTimeoutAndDecodesItems() async throws {
        StubURLProtocol.handler = { _ in (200, try fixture("poll-events")) }
        let items = try await client.poll(queueId: "{abc}", timeout: 10)
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].path, "player:player/data/playTime")
        XCTAssertEqual(items[0].itemType, "update")
        XCTAssertEqual(items[0].value["i64_"].intValue, 59172)
        XCTAssertEqual(items[1].value, .i32(42))
        let comps = URLComponents(url: StubURLProtocol.requests[0].url!, resolvingAgainstBaseURL: false)!
        XCTAssertEqual(comps.path, "/api/event/pollQueue")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "queueId" })?.value, "{abc}")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "timeout" })?.value, "10")
        XCTAssertEqual(StubURLProtocol.requests[0].timeoutInterval, 15)
    }

    func testBadHostThrowsBeforeNetwork() async {
        let bad = KefClient(host: "not a host", configuration: StubURLProtocol.makeSession())
        do {
            _ = try await bad.getData(path: "player:volume")
            XCTFail("expected throw")
        } catch let error as KefError {
            XCTAssertEqual(error, .badHost("not a host"))
        } catch {
            XCTFail("wrong error \(error)")
        }
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
    }
}
