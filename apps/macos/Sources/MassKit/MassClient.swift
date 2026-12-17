import Foundation
import KefKit

public enum MassError: Error, Equatable, Sendable {
    /// Music Assistant answered with this HTTP status.
    case http(Int)
    /// No answer, or an answer that is not JSON.
    case unreachable(String)
    case badURL
}

/// Music Assistant's HTTP API: `POST <url>/api` with `{command, args}` and a bearer token.
public protocol MassAPI: Sendable {
    func command(_ command: String, args: [String: JSONValue], url: String, token: String) async throws -> JSONValue
}

public final class MassClient: MassAPI, @unchecked Sendable {
    private let session: URLSession
    private static let maxResponseBytes = 4 * 1024 * 1024

    public init(configuration: URLSessionConfiguration = .ephemeral) {
        configuration.timeoutIntervalForRequest = 5
        self.session = URLSession(configuration: configuration)
    }

    public func command(_ command: String, args: [String: JSONValue], url: String, token: String) async throws -> JSONValue {
        guard MassRules.isValidURL(url), let endpoint = URL(string: url + "/api") else { throw MassError.badURL }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 5
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONValue.object(["command": .string(command), "args": .object(args)]).encoded()
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw MassError.unreachable(error.localizedDescription)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw MassError.http(status) }
        guard data.count <= Self.maxResponseBytes else { throw MassError.unreachable("response too large") }
        if data.isEmpty { return .null }
        do {
            return try JSONValue.parse(data)
        } catch {
            throw MassError.unreachable("not JSON")
        }
    }
}
