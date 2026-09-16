import Foundation

public enum VolumeDirection: Sendable, Equatable {
    case up
    case down
}

/// One press of a volume hotkey, as a new absolute volume for `SpeakerStore.setVolume`.
public enum VolumeStep {
    /// What Settings offers. A larger step crosses the range too fast under key repeat.
    public static let range = 1...10
    public static let defaultStep = 2

    public static func next(from current: Int,
                            _ direction: VolumeDirection,
                            step: Int,
                            limits: VolumeLimits,
                            hardMax: Int) -> Int {
        let size = Swift.min(Swift.max(step, range.lowerBound), range.upperBound)
        let target = current + (direction == .up ? size : -size)
        let clamped = limits.clamp(target, hardMax: hardMax)
        // The speaker can sit outside the limits already, because the remote does not know
        // about them. Clamping alone would then send a down press upwards, so a press may
        // only move the volume in the direction it asks for.
        switch direction {
        case .up: return Swift.max(clamped, current)
        case .down: return Swift.min(clamped, current)
        }
    }
}
