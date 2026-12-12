import XCTest
@testable import KefKit

final class ReEnableBudgetTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_000_000)

    func testAllowsUpToTheLimitInsideTheWindow() {
        var budget = ReEnableBudget(limit: 3, window: 10)
        XCTAssertTrue(budget.allows(at: start))
        XCTAssertTrue(budget.allows(at: start.addingTimeInterval(1)))
        XCTAssertTrue(budget.allows(at: start.addingTimeInterval(2)))
    }

    func testRefusesOnceTheLimitIsReached() {
        var budget = ReEnableBudget(limit: 2, window: 10)
        XCTAssertTrue(budget.allows(at: start))
        XCTAssertTrue(budget.allows(at: start.addingTimeInterval(0.01)))
        XCTAssertFalse(budget.allows(at: start.addingTimeInterval(0.02)))
        XCTAssertFalse(budget.allows(at: start.addingTimeInterval(9)))
    }

    /// A tap that macOS switches off now and then over an evening is normal; only a burst
    /// is a runaway loop, so the budget refills as the window moves on.
    func testRefillsWhenTheWindowHasPassed() {
        var budget = ReEnableBudget(limit: 2, window: 10)
        XCTAssertTrue(budget.allows(at: start))
        XCTAssertTrue(budget.allows(at: start.addingTimeInterval(1)))
        XCTAssertFalse(budget.allows(at: start.addingTimeInterval(2)))
        XCTAssertTrue(budget.allows(at: start.addingTimeInterval(11.5)))
    }
}
