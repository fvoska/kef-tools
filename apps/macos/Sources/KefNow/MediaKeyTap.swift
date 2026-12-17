import AppKit
import KefKit

/// Takes the keyboard's volume and mute keys before macOS sees them, so they move the
/// speaker's own volume instead of the Mac's output level.
///
/// The keys arrive as system-defined events, which only an event tap can see; that needs
/// Accessibility permission. A press is swallowed only when `onPress` says it was used, so
/// a Mac with no speaker configured keeps its normal volume keys.
@MainActor
final class MediaKeyTap {
    /// Returns true when the press was used. False leaves the key to macOS.
    var onPress: ((MediaKeyPress) -> Bool)?
    /// The tap had to be given up. It is already stopped; the string says why.
    var onGaveUp: ((String) -> Void)?

    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var budget = ReEnableBudget(limit: 5, window: 10)

    var isRunning: Bool { tap != nil }

    /// Whether the app may create an event tap. With `prompt` it opens the System Settings
    /// panel; macOS shows that prompt once per binary, so pass false for silent checks.
    static func hasPermission(prompt: Bool) -> Bool {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        return AXIsProcessTrustedWithOptions([key: prompt] as CFDictionary)
    }

    @discardableResult
    func start() -> Bool {
        guard tap == nil else { return true }
        let mask = CGEventMask(1 << NSEvent.EventType.systemDefined.rawValue)
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap,
                                          place: .headInsertEventTap,
                                          options: .defaultTap,
                                          eventsOfInterest: mask,
                                          callback: mediaKeyTapCallback,
                                          userInfo: Unmanaged.passUnretained(self).toOpaque())
        else {
            ActivityLog.shared.warn("volume keys: macOS refused the event tap")
            return false
        }

        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        self.tap = tap
        self.source = source
        budget = ReEnableBudget(limit: 5, window: 10)
        ActivityLog.shared.info("volume keys: tap started")
        return true
    }

    func stop() {
        if tap != nil { ActivityLog.shared.info("volume keys: tap stopped") }
        if let tap {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
        }
        if let source {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
        }
        tap = nil
        source = nil
    }

    fileprivate func handle(type: CGEventType, event: CGEvent) -> Unmanaged<CGEvent>? {
        // macOS switches a tap off when its callback is too slow, and after some input
        // changes. Switching it on again is the normal answer — but never blindly: with the
        // permission taken away in System Settings the system disables the tap again at
        // once, and that loop sits on the path every key event takes. Checking the
        // permission first, and counting how often this happens, keeps it a loop of one.
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            let trusted = Self.hasPermission(prompt: false)
            let cause = type == .tapDisabledByTimeout ? "timeout" : "user input"
            if trusted, budget.allows(at: Date()) {
                ActivityLog.shared.warn("volume keys: macOS switched the tap off (\(cause)), switching it on again")
                if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
            } else {
                let reason = trusted
                    ? "macOS keeps switching the volume keys off, so KEF Now stopped using them."
                    : "Accessibility permission is gone, so the volume keys went back to macOS."
                ActivityLog.shared.error("volume keys: macOS switched the tap off (\(cause)), giving up: \(reason)")
                // Tearing the tap down inside its own callback is not safe. Do it after.
                DispatchQueue.main.async { [weak self] in
                    self?.stop()
                    self?.onGaveUp?(reason)
                }
            }
            return Unmanaged.passUnretained(event)
        }
        guard let nsEvent = NSEvent(cgEvent: event), nsEvent.type == .systemDefined,
              let press = MediaKeyDecoder.press(subtype: Int(nsEvent.subtype.rawValue), data1: nsEvent.data1)
        else { return Unmanaged.passUnretained(event) }
        logIfLate(nsEvent, press: press)
        guard onPress?(press) == true else { return Unmanaged.passUnretained(event) }
        return nil
    }

    /// A key event that waited long before it got here means the main thread was busy.
    /// macOS switches the tap off when that goes on too long, so the wait is worth a line.
    private func logIfLate(_ event: NSEvent, press: MediaKeyPress) {
        // `NSEvent.timestamp` is seconds since startup, the clock `systemUptime` reads.
        // Zero means the event carries no time, so there is nothing to measure.
        guard event.timestamp > 0 else { return }
        let waited = ProcessInfo.processInfo.systemUptime - event.timestamp
        guard waited > 0.25 else { return }
        ActivityLog.shared.warn("volume keys: \(press.key) waited \(String(format: "%.2f", waited)) s for the main thread")
    }
}

/// The run loop source lives on the main run loop, so this always runs on the main thread.
private let mediaKeyTapCallback: CGEventTapCallBack = { _, type, event, userInfo in
    guard let userInfo else { return Unmanaged.passUnretained(event) }
    let tap = Unmanaged<MediaKeyTap>.fromOpaque(userInfo).takeUnretainedValue()
    return MainActor.assumeIsolated { tap.handle(type: type, event: event) }
}
