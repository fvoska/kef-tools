import Foundation

public enum MediaKey: Sendable, Equatable {
    case volumeUp
    case volumeDown
    case mute
}

public struct MediaKeyPress: Sendable, Equatable {
    public var key: MediaKey
    public var isRepeat: Bool

    public init(key: MediaKey, isRepeat: Bool) {
        self.key = key
        self.isRepeat = isRepeat
    }
}

/// Reads the volume keys out of a macOS system-defined event.
///
/// The keyboard's volume and mute keys arrive as `NSEvent` type `systemDefined`, subtype
/// `NX_SUBTYPE_AUX_CONTROL_BUTTONS` (8). `data1` packs the key code in the high 16 bits and
/// flags in the low 16: the key state in `0xFF00` (`0x0A` down, `0x0B` up) and the repeat bit
/// in `0x01`. The key codes are `NX_KEYTYPE_SOUND_UP` (0), `SOUND_DOWN` (1) and `MUTE` (7).
public enum MediaKeyDecoder {
    public static let auxControlSubtype = 8

    private static let keyDown = 0x0A

    public static func press(subtype: Int, data1: Int) -> MediaKeyPress? {
        guard subtype == auxControlSubtype else { return nil }
        let flags = data1 & 0x0000FFFF
        guard (flags & 0xFF00) >> 8 == keyDown else { return nil }

        let key: MediaKey
        switch (data1 & 0xFFFF0000) >> 16 {
        case 0: key = .volumeUp
        case 1: key = .volumeDown
        case 7: key = .mute
        // Play, next and previous also arrive here. They are not ours, so the system keeps them.
        default: return nil
        }

        let isRepeat = flags & 0x01 != 0
        // Holding mute would otherwise toggle it many times a second.
        guard !(isRepeat && key == .mute) else { return nil }
        return MediaKeyPress(key: key, isRepeat: isRepeat)
    }
}
