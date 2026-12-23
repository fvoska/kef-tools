import AppKit
import Carbon.HIToolbox
import Observation
import KefKit

/// The two ways a key press reaches the speaker's volume: a Carbon chord and the keyboard's
/// own volume keys. They are independent — either, both or neither may run — and both end in
/// `onPress`.
@MainActor
@Observable
final class VolumeHotkeys {
    /// Returns true when the press was used. The volume keys are swallowed only then, so the
    /// Mac keeps its normal keys when no speaker is reachable.
    @ObservationIgnored var onPress: ((MediaKeyPress) -> Bool)?

    static let chordDescription = "⌃⌥↑ / ⌃⌥↓"

    private(set) var chordError: String?
    private(set) var keysError: String?
    /// Other apps that can take the volume keys before this one sees them.
    private(set) var appsInFront: [String] = []
    /// An error says the keys do not work at all, so it goes before this warning.
    var keysWarning: String? { keysError == nil ? VolumeKeyConflict.warning(for: appsInFront) : nil }

    @ObservationIgnored private var chordIDs: [UInt32] = []
    @ObservationIgnored private let repeater = KeyRepeater()
    @ObservationIgnored private let tap = MediaKeyTap()
    @ObservationIgnored private var watchdog: Timer?
    /// Nil until the first check, so the log shows the permission at start as well.
    @ObservationIgnored private var wasTrusted: Bool?
    /// Set when the tap had to be given up. Cleared when the permission comes back, or when
    /// the user switches the setting off and on, so a broken tap is not started over and over.
    @ObservationIgnored private var isBlocked = false

    init() {
        tap.onPress = { [weak self] press in self?.onPress?(press) ?? false }
        tap.onGaveUp = { [weak self] reason in
            self?.isBlocked = true
            self?.keysError = reason
        }
    }

    // MARK: Chord

    func setChordEnabled(_ on: Bool) {
        chordIDs.forEach(HotkeyCenter.shared.unregister)
        chordIDs = []
        repeater.stop()
        chordError = nil
        guard on else { return }

        let modifiers = UInt32(controlKey | optionKey)
        let keys: [(UInt32, MediaKey)] = [
            (UInt32(kVK_UpArrow), .volumeUp),
            (UInt32(kVK_DownArrow), .volumeDown),
        ]
        do {
            for (code, key) in keys {
                let id = try HotkeyCenter.shared.register(.init(
                    keyCode: code,
                    modifiers: modifiers,
                    onPress: { [weak self] in self?.startRepeating(key, keyCode: code) },
                    // Both chords share one repeater, so releasing either one stops the repeat.
                    // Rolling from one to the other while held is the only case, and it ends
                    // in a stopped repeat rather than a stuck one.
                    onRelease: { [weak self] in self?.repeater.stop() }
                ))
                chordIDs.append(id)
            }
        } catch {
            chordIDs.forEach(HotkeyCenter.shared.unregister)
            chordIDs = []
            chordError = error.localizedDescription
        }
    }

    private func startRepeating(_ key: MediaKey, keyCode: UInt32) {
        var isFirst = true
        repeater.start { [weak self] in
            guard let self else { return }
            // The release event is what normally stops this. Reading the hardware state as
            // well means a release that never arrives (a space switch, a lost event) cannot
            // leave the repeat running and drive the volume to the ceiling.
            guard isFirst || CGEventSource.keyState(.combinedSessionState, key: CGKeyCode(keyCode)) else {
                return self.repeater.stop()
            }
            _ = self.onPress?(MediaKeyPress(key: key, isRepeat: !isFirst))
            isFirst = false
        }
    }

    // MARK: Volume keys

    /// `prompt` opens the Accessibility panel; pass false for the check at launch, so a
    /// permission taken away does not throw a dialog at the user on every start.
    func setKeysEnabled(_ on: Bool, prompt: Bool = true) {
        watchdog?.invalidate()
        watchdog = nil
        isBlocked = false
        ActivityLog.shared.info("volume keys: \(on ? "on" : "off")")
        guard on else {
            tap.stop()
            keysError = nil
            checkForAppsInFront()
            return
        }
        if prompt { _ = MediaKeyTap.hasPermission(prompt: true) }
        reconcile()
        checkForAppsInFront()
        // The permission is given and taken away in System Settings, outside the app, so it
        // is watched rather than read once: the tap starts as soon as the permission
        // appears, and stops as soon as it goes, before any key is pressed.
        watchdog = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self else { return timer.invalidate() }
                self.reconcile()
                self.checkForAppsInFront()
            }
        }
    }

    /// Brings the tap in line with the permission.
    private func reconcile() {
        let trusted = MediaKeyTap.hasPermission(prompt: false)
        defer { wasTrusted = trusted }

        if trusted != wasTrusted {
            ActivityLog.shared.info("volume keys: Accessibility permission \(trusted ? "given" : "not given")")
        }
        guard trusted else {
            tap.stop()
            keysError = "KEF Now needs Accessibility permission for the volume keys."
            return
        }
        // The permission just came back, so whatever failed before deserves another try.
        if wasTrusted != true { isBlocked = false }
        guard !isBlocked, !tap.isRunning else { return }
        if tap.start() {
            keysError = nil
        } else {
            isBlocked = true
            keysError = "macOS refused the event tap. Switch this off and on again."
        }
    }

    /// Another app can put its tap in front of ours at any time, and nothing reports that:
    /// the keys just stop arriving. So the system's tap list is read on the same timer.
    private func checkForAppsInFront() {
        var names: [String] = []
        if tap.isRunning {
            for pid in VolumeKeyConflict.pidsInFront(of: getpid(), in: EventTapInfo.current()) {
                let name = NSRunningApplication(processIdentifier: pid)?.localizedName ?? "Another app (pid \(pid))"
                if !names.contains(name) { names.append(name) }
            }
        }
        // Setting an observed property redraws Settings, so only a real change is written.
        guard names != appsInFront else { return }
        appsInFront = names
        if names.isEmpty {
            ActivityLog.shared.info("volume keys: no other app can take the keys first any more")
        } else {
            ActivityLog.shared.warn("volume keys: \(VolumeKeyConflict.list(names)) can take the keys before KEF Now")
        }
    }

    func openAccessibilitySettings() {
        let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        if let url { NSWorkspace.shared.open(url) }
    }
}
