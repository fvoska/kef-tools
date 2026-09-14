import XCTest
@testable import KefKit

final class VolumeLimitsTests: XCTestCase {
    func testNoLimitsPassValuesThroughWithinHardRange() {
        XCTAssertFalse(VolumeLimits.none.isActive)
        XCTAssertEqual(VolumeLimits.none.range(hardMax: 100), 0...100)
        XCTAssertEqual(VolumeLimits.none.clamp(42, hardMax: 100), 42)
    }

    func testClampsToMinAndMax() {
        let limits = VolumeLimits(min: 10, max: 60)
        XCTAssertTrue(limits.isActive)
        XCTAssertEqual(limits.clamp(3, hardMax: 100), 10)
        XCTAssertEqual(limits.clamp(75, hardMax: 100), 60)
        XCTAssertEqual(limits.clamp(30, hardMax: 100), 30)
    }

    func testOneSidedLimits() {
        XCTAssertEqual(VolumeLimits(min: 20).range(hardMax: 100), 20...100)
        XCTAssertEqual(VolumeLimits(max: 50).range(hardMax: 100), 0...50)
        XCTAssertEqual(VolumeLimits(max: 50).clamp(80, hardMax: 100), 50)
    }

    func testInvertedOrOutOfRangeLimitsAreRepaired() {
        XCTAssertEqual(VolumeLimits(min: 70, max: 30).range(hardMax: 100), 70...70)
        XCTAssertEqual(VolumeLimits(min: -5, max: 500).range(hardMax: 100), 0...100)
        XCTAssertEqual(VolumeLimits(min: 90).range(hardMax: 60), 60...60)
    }
}
