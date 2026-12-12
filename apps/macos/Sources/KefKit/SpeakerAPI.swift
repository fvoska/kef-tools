import Foundation

public struct PollItem: Equatable, Sendable {
    public let path: String
    public let itemType: String
    public let value: JSONValue

    public init(path: String, itemType: String, value: JSONValue) {
        self.path = path
        self.itemType = itemType
        self.value = value
    }
}

public enum KefError: Error, Equatable {
    case badHost(String)
    case transport(String)
    case http(status: Int, body: String)
    case invalidPath(String)
    case decode(path: String, detail: String)
}

/// The four speaker operations the app needs. `KefClient` is the real one;
/// tests inject fakes.
public protocol SpeakerAPI: Sendable {
    func getData(path: String) async throws -> JSONValue
    func setData(path: String, roles: String, value: JSONValue) async throws
    func subscribe(paths: [String]) async throws -> String
    func poll(queueId: String, timeout: Int) async throws -> [PollItem]
}
