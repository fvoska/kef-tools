import XCTest
@testable import KefKit

final class VolumeStepTests: XCTestCase {
    func testStepsUpAndDownByTheGivenAmount() {
        XCTAssertEqual(VolumeStep.next(from: 40, .up, step: 2, limits: .none, hardMax: 100), 42)
        XCTAssertEqual(VolumeStep.next(from: 40, .down, step: 2, limits: .none, hardMax: 100), 38)
        XCTAssertEqual(VolumeStep.next(from: 40, .up, step: 5, limits: .none, hardMax: 100), 45)
    }

    func testStopsAtTheSpeakerRange() {
        XCTAssertEqual(VolumeStep.next(from: 1, .down, step: 5, limits: .none, hardMax: 100), 0)
        XCTAssertEqual(VolumeStep.next(from: 0, .down, step: 5, limits: .none, hardMax: 100), 0)
        XCTAssertEqual(VolumeStep.next(from: 98, .up, step: 5, limits: .none, hardMax: 100), 100)
        XCTAssertEqual(VolumeStep.next(from: 58, .up, step: 5, limits: .none, hardMax: 60), 60)
    }

    func testStopsAtTheConfiguredLimits() {
        let limits = VolumeLimits(min: 10, max: 60)
        XCTAssertEqual(VolumeStep.next(from: 12, .down, step: 5, limits: limits, hardMax: 100), 10)
        XCTAssertEqual(VolumeStep.next(from: 58, .up, step: 5, limits: limits, hardMax: 100), 60)
    }

    /// The speaker can already sit outside the limits (the remote does not know about them).
    /// A press then moves towards the allowed range, and never the wrong way.
    func testAVolumeOutsideTheLimitsNeverMovesTheWrongWay() {
        let limits = VolumeLimits(min: 20, max: 70)
        XCTAssertEqual(VolumeStep.next(from: 5, .down, step: 2, limits: limits, hardMax: 100), 5)
        XCTAssertEqual(VolumeStep.next(from: 5, .up, step: 2, limits: limits, hardMax: 100), 20)
        XCTAssertEqual(VolumeStep.next(from: 90, .up, step: 2, limits: limits, hardMax: 100), 90)
        XCTAssertEqual(VolumeStep.next(from: 90, .down, step: 2, limits: limits, hardMax: 100), 70)
    }

    /// The step comes from UserDefaults, so a value outside the settings range is repaired.
    func testStepIsClampedToTheSettableRange() {
        XCTAssertEqual(VolumeStep.range, 1...10)
        XCTAssertEqual(VolumeStep.defaultStep, 2)
        XCTAssertEqual(VolumeStep.next(from: 40, .up, step: 0, limits: .none, hardMax: 100), 41)
        XCTAssertEqual(VolumeStep.next(from: 40, .up, step: -3, limits: .none, hardMax: 100), 41)
        XCTAssertEqual(VolumeStep.next(from: 40, .up, step: 99, limits: .none, hardMax: 100), 50)
    }
}
