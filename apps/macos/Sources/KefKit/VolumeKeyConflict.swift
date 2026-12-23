import CoreGraphics
import Foundation

/// One entry of the system's event tap list, with only what the volume keys need.
public struct EventTapInfo: Sendable, Equatable {
    /// Where the tap sits. Events pass these levels in this order.
    public enum Level: UInt32, Sendable {
        case hid = 0
        case session = 1
        case annotatedSession = 2
    }

    public var pid: Int32
    /// The one process this tap watches, or 0 for all of them.
    public var targetPid: Int32
    public var level: Level
    public var eventMask: UInt64
    /// False for a listen-only tap, which cannot swallow anything.
    public var isActive: Bool
    public var isEnabled: Bool

    public init(pid: Int32, targetPid: Int32, level: Level, eventMask: UInt64, isActive: Bool, isEnabled: Bool) {
        self.pid = pid
        self.targetPid = targetPid
        self.level = level
        self.eventMask = eventMask
        self.isActive = isActive
        self.isEnabled = isEnabled
    }

    /// Every tap on the system, in the order macOS lists them. Needs no permission.
    public static func current() -> [EventTapInfo] {
        var count: UInt32 = 0
        guard CGGetEventTapList(0, nil, &count) == .success, count > 0 else { return [] }
        var taps = [CGEventTapInformation](repeating: CGEventTapInformation(), count: Int(count))
        guard CGGetEventTapList(count, &taps, &count) == .success else { return [] }
        // The list can shrink between the two calls.
        return taps.prefix(Int(count)).compactMap { tap in
            guard let level = Level(rawValue: tap.tapPoint.rawValue) else { return nil }
            return EventTapInfo(pid: tap.tappingProcess, targetPid: tap.processBeingTapped, level: level,
                                eventMask: tap.eventsOfInterest, isActive: tap.options == .defaultTap,
                                isEnabled: tap.enabled)
        }
    }
}

/// Finds other apps that can swallow the volume keys before KEF Now sees them.
///
/// macOS does not say whether an app really takes a key, only that its tap could, so this
/// is a warning and never a reason to stop.
public enum VolumeKeyConflict {
    /// `NSEvent.EventType.systemDefined` (14), the event type the volume keys arrive as.
    private static let systemDefinedMask: UInt64 = 1 << 14

    /// The processes whose taps are probably in front of `ownPid`'s, each listed once.
    /// Empty when `ownPid` has no working tap.
    ///
    /// `taps` must be in the system's order: newest first (observed 2026-12-23 on macOS 27,
    /// not documented). New taps normally go in at the head, so newer is taken as in front.
    public static func pidsInFront(of ownPid: Int32, in taps: [EventTapInfo]) -> [Int32] {
        let candidates = taps.filter {
            $0.isEnabled && $0.isActive && $0.targetPid == 0 && $0.eventMask & systemDefinedMask != 0
        }
        guard let own = candidates.firstIndex(where: { $0.pid == ownPid && $0.level == .session }) else { return [] }

        var pids: [Int32] = []
        for (index, tap) in candidates.enumerated() where tap.pid != ownPid && !pids.contains(tap.pid) {
            if tap.level == .hid || (tap.level == .session && index < own) { pids.append(tap.pid) }
        }
        return pids
    }

    /// The names as running text: "A", "A and B", "A, B and C".
    public static func list(_ names: [String]) -> String {
        guard names.count > 1, let last = names.last else { return names.first ?? "" }
        return names.dropLast().joined(separator: ", ") + " and " + last
    }

    public static func warning(for names: [String]) -> String? {
        guard !names.isEmpty else { return nil }
        return "\(list(names)) can take the volume keys before KEF Now. If they do not work, turn off "
            + "\(names.count == 1 ? "its" : "their") volume key control, or switch this off and on again."
    }
}
