import XCTest
@testable import KefKit

final class VolumeKeyConflictTests: XCTestCase {
    private let own: Int32 = 100

    private func tap(_ pid: Int32, level: EventTapInfo.Level = .session, mask: UInt64 = 0x4000,
                     active: Bool = true, enabled: Bool = true, target: Int32 = 0) -> EventTapInfo {
        EventTapInfo(pid: pid, targetPid: target, level: level, eventMask: mask,
                     isActive: active, isEnabled: enabled)
    }

    private func pids(_ taps: [EventTapInfo]) -> [Int32] {
        VolumeKeyConflict.pidsInFront(of: own, in: taps)
    }

    func testNewerTapIsInFrontAndOlderIsNot() {
        XCTAssertEqual(pids([tap(1, mask: 0x4c00), tap(own), tap(2)]), [1])
    }

    func testTapsThatCannotTakeTheKeysAreIgnored() {
        XCTAssertEqual(pids([
            tap(1, mask: 0x6001c00),   // other events
            tap(2, active: false),     // listen-only
            tap(3, enabled: false),
            tap(4, target: 55),        // taps one process only
            tap(5, level: .annotatedSession),
            tap(own),
        ]), [])
    }

    func testHIDTapIsInFrontWhateverItsAge() {
        XCTAssertEqual(pids([tap(own), tap(1, level: .hid)]), [1])
    }

    func testNothingToReportWithoutOurOwnTap() {
        XCTAssertEqual(pids([tap(1), tap(2, level: .hid)]), [])
        XCTAssertEqual(pids([tap(1), tap(own, mask: 0x2)]), [])
    }

    func testAnAppWithTwoTapsIsListedOnce() {
        XCTAssertEqual(pids([tap(1), tap(2), tap(1), tap(own)]), [1, 2])
    }

    func testWarningNamesEveryApp() {
        XCTAssertNil(VolumeKeyConflict.warning(for: []))
        XCTAssertEqual(VolumeKeyConflict.warning(for: ["BetterDisplay"]),
                       "BetterDisplay can take the volume keys before KEF Now. If they do not work, "
                       + "turn off its volume key control, or switch this off and on again.")
        XCTAssertEqual(VolumeKeyConflict.warning(for: ["A", "B", "C"]),
                       "A, B and C can take the volume keys before KEF Now. If they do not work, "
                       + "turn off their volume key control, or switch this off and on again.")
    }
}
