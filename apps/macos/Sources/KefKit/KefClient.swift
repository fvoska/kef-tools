import Foundation

public final class KefClient: SpeakerAPI, @unchecked Sendable {
    private let host: String
    private let baseURL: URL?
    private let session: URLSession

    public init(host: String, configuration: URLSessionConfiguration = .default) {
        self.host = host
        var comps = URLComponents()
        comps.scheme = "http"
        comps.host = host
        comps.port = 80
        self.baseURL = host.contains(" ") ? nil : comps.url
        self.session = URLSession(configuration: configuration)
    }

    public func getData(path: String) async throws -> JSONValue {
        let url = try url("/api/getData", query: [("path", path), ("roles", "value")])
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = 15
        let data = try await send(request, path: path)
        return try decode(data, path: path)
    }

    public func setData(path: String, roles: String, value: JSONValue) async throws {
        let url = try url("/api/setData", query: [])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: JSONValue = .object(["path": .string(path), "roles": .string(roles), "value": value])
        request.httpBody = try body.encoded()
        _ = try await send(request, path: path)
    }

    public func subscribe(paths: [String]) async throws -> String {
        let url = try url("/api/event/modifyQueue", query: [])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let entries = paths.map { JSONValue.object(["path": .string($0), "type": .string("itemWithValue")]) }
        let body: JSONValue = .object(["subscribe": .array(entries), "unsubscribe": .array([])])
        request.httpBody = try body.encoded()
        let data = try await send(request, path: "modifyQueue")
        guard let id = try decode(data, path: "modifyQueue").stringValue, !id.isEmpty else {
            throw KefError.decode(path: "modifyQueue", detail: "queue id missing")
        }
        return id
    }

    public func poll(queueId: String, timeout: Int) async throws -> [PollItem] {
        let url = try url("/api/event/pollQueue", query: [("queueId", queueId), ("timeout", String(timeout))])
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = TimeInterval(timeout + 5)
        let data = try await send(request, path: "pollQueue")
        let json = try decode(data, path: "pollQueue")
        guard case .array(let items) = json else {
            throw KefError.decode(path: "pollQueue", detail: "expected array")
        }
        return items.compactMap { item in
            guard let path = item["path"].stringValue else { return nil }
            return PollItem(path: path, itemType: item["itemType"].stringValue ?? "", value: item["itemValue"])
        }
    }

    // MARK: - Internals

    private func url(_ endpoint: String, query: [(String, String)]) throws -> URL {
        guard let baseURL, var comps = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw KefError.badHost(host)
        }
        comps.path = endpoint
        comps.queryItems = query.isEmpty ? nil : query.map { URLQueryItem(name: $0.0, value: $0.1) }
        guard let url = comps.url else { throw KefError.badHost(host) }
        return url
    }

    private func send(_ request: URLRequest, path: String) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw KefError.transport(error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else {
            throw KefError.transport("non-HTTP response")
        }
        guard (200..<300).contains(http.statusCode) else {
            let body = String(decoding: data, as: UTF8.self)
            if body.contains("invalidPath") { throw KefError.invalidPath(path) }
            throw KefError.http(status: http.statusCode, body: body)
        }
        return data
    }

    private func decode(_ data: Data, path: String) throws -> JSONValue {
        do {
            return try JSONValue.parse(data)
        } catch {
            throw KefError.decode(path: path, detail: String(describing: error))
        }
    }
}
