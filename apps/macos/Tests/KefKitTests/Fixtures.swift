import Foundation
import XCTest

func fixture(_ name: String) throws -> Data {
    guard let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures") else {
        throw XCTSkip("Missing fixture \(name).json")
    }
    return try Data(contentsOf: url)
}
