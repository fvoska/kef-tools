import XCTest
@testable import KefKit

final class MediaKeyTests: XCTestCase {
    /// Builds the `data1` payload of a system-defined key event, the way macOS packs it.
    private func data1(keyCode: Int, down: Bool = true, isRepeat: Bool = false) -> Int {
        (keyCode << 16) | ((down ? 0x0A : 0x0B) << 8) | (isRepeat ? 1 : 0)
    }

    func testDecodesTheVolumeAndMuteKeys() {
        let subtype = MediaKeyDecoder.auxControlSubtype
        XCTAssertEqual(MediaKeyDecoder.press(subtype: subtype, data1: data1(keyCode: 0)),
                       MediaKeyPress(key: .volumeUp, isRepeat: false))
        XCTAssertEqual(MediaKeyDecoder.press(subtype: subtype, data1: data1(keyCode: 1)),
                       MediaKeyPress(key: .volumeDown, isRepeat: false))
        XCTAssertEqual(MediaKeyDecoder.press(subtype: subtype, data1: data1(keyCode: 7)),
                       MediaKeyPress(key: .mute, isRepeat: false))
    }

    func testHoldingAVolumeKeyRepeats() {
        let press = MediaKeyDecoder.press(subtype: MediaKeyDecoder.auxControlSubtype,
                                          data1: data1(keyCode: 0, isRepeat: true))
        XCTAssertEqual(press, MediaKeyPress(key: .volumeUp, isRepeat: true))
    }

    /// Holding mute must not toggle it over and over.
    func testHoldingMuteDoesNotRepeat() {
        XCTAssertNil(MediaKeyDecoder.press(subtype: MediaKeyDecoder.auxControlSubtype,
                                           data1: data1(keyCode: 7, isRepeat: true)))
    }

    func testIgnoresKeyUpOtherKeysAndOtherSubtypes() {
        let subtype = MediaKeyDecoder.auxControlSubtype
        XCTAssertNil(MediaKeyDecoder.press(subtype: subtype, data1: data1(keyCode: 0, down: false)))
        // 16, 19, 20 are play/pause, next and previous: not ours, so the system keeps them.
        XCTAssertNil(MediaKeyDecoder.press(subtype: subtype, data1: data1(keyCode: 16)))
        XCTAssertNil(MediaKeyDecoder.press(subtype: subtype, data1: data1(keyCode: 19)))
        XCTAssertNil(MediaKeyDecoder.press(subtype: subtype + 1, data1: data1(keyCode: 0)))
    }
}
