import AppKit
import Carbon.HIToolbox

/// Carbon hot keys: key combinations that reach the app while another app is in front.
/// `RegisterEventHotKey` asks for no permission, unlike an event tap or a global
/// `NSEvent` monitor, and it is still the only user-space API for this on macOS 14.
///
/// It reports a press and a release but never auto-repeat, so holding a key is handled
/// by `KeyRepeater`.
@MainActor
final class HotkeyCenter {
    static let shared = HotkeyCenter()

    struct Registration {
        let keyCode: UInt32
        let modifiers: UInt32
        let onPress: () -> Void
        let onRelease: () -> Void
    }

    private struct Entry {
        let ref: EventHotKeyRef
        let registration: Registration
    }

    private var entries: [UInt32: Entry] = [:]
    private var nextID: UInt32 = 1
    private var handler: EventHandlerRef?

    /// Registers one combination and returns the token to unregister it with.
    /// Throws `HotkeyError.taken` when another app already owns the combination.
    func register(_ registration: Registration) throws -> UInt32 {
        try installHandlerIfNeeded()
        let id = nextID
        nextID += 1

        var ref: EventHotKeyRef?
        let hotKeyID = EventHotKeyID(signature: Self.signature, id: id)
        let status = RegisterEventHotKey(registration.keyCode, registration.modifiers, hotKeyID,
                                         GetEventDispatcherTarget(), 0, &ref)
        guard status == noErr, let ref else { throw HotkeyError(status: status) }
        entries[id] = Entry(ref: ref, registration: registration)
        return id
    }

    func unregister(_ id: UInt32) {
        guard let entry = entries.removeValue(forKey: id) else { return }
        UnregisterEventHotKey(entry.ref)
    }

    fileprivate func fire(id: UInt32, pressed: Bool) {
        guard let entry = entries[id] else { return }
        if pressed {
            entry.registration.onPress()
        } else {
            entry.registration.onRelease()
        }
    }

    // MARK: Carbon plumbing

    /// Four-character code "KEFN", the owner tag Carbon carries back in the event.
    private static let signature = OSType(0x4B45464E)

    private func installHandlerIfNeeded() throws {
        guard handler == nil else { return }
        var specs = [
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased)),
        ]
        var installed: EventHandlerRef?
        let status = InstallEventHandler(GetEventDispatcherTarget(), hotkeyEventHandler,
                                         specs.count, &specs, nil, &installed)
        guard status == noErr else { throw HotkeyError(status: status) }
        handler = installed
    }
}

struct HotkeyError: LocalizedError {
    let status: OSStatus

    var errorDescription: String? {
        status == OSStatus(eventHotKeyExistsErr)
            ? "Another app already uses this shortcut."
            : "The system refused the shortcut (error \(status))."
    }
}

/// Carbon dispatches its events on the main run loop, so this always runs on the main thread.
private func hotkeyEventHandler(_ callRef: EventHandlerCallRef?,
                                _ event: EventRef?,
                                _ userData: UnsafeMutableRawPointer?) -> OSStatus {
    guard let event else { return OSStatus(eventNotHandledErr) }
    var id = EventHotKeyID()
    let status = GetEventParameter(event, EventParamName(kEventParamDirectObject),
                                   EventParamType(typeEventHotKeyID), nil,
                                   MemoryLayout<EventHotKeyID>.size, nil, &id)
    guard status == noErr else { return status }
    let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
    MainActor.assumeIsolated {
        HotkeyCenter.shared.fire(id: id.id, pressed: pressed)
    }
    return noErr
}

/// Repeats an action while a key is held, at the speed the user set in System Settings.
/// Carbon hot keys do not auto-repeat; the volume keys do, and they do not need this.
@MainActor
final class KeyRepeater {
    private var timer: Timer?

    func start(_ action: @escaping () -> Void) {
        stop()
        action()
        timer = Timer.scheduledTimer(withTimeInterval: NSEvent.keyRepeatDelay, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                action()
                self.timer = Timer.scheduledTimer(withTimeInterval: NSEvent.keyRepeatInterval, repeats: true) { _ in
                    MainActor.assumeIsolated { action() }
                }
            }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }
}
