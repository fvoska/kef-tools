import Foundation
import Observation
import ServiceManagement
import KefKit

@MainActor
@Observable
final class AppModel {
    static let hostKey = "kefHost"
    static let menuBarArtworkKey = "menuBarArtwork"
    static let volumeMinKey = "volumeMin"
    static let volumeMaxKey = "volumeMax"

    /// nil until the user picks or enters a speaker (first-run setup screen).
    var host: String? {
        didSet {
            guard host != oldValue else { return }
            if let host, !host.isEmpty {
                UserDefaults.standard.set(host, forKey: Self.hostKey)
            } else {
                UserDefaults.standard.removeObject(forKey: Self.hostKey)
            }
            restart()
        }
    }

    /// nil while no host is configured.
    private(set) var store: SpeakerStore?

    /// Menu bar thumbnail of the current cover art.
    let artwork = MenuBarArtwork()

    /// Whether the menu bar icon shows the current cover art (default on).
    var showsMenuBarArtwork: Bool {
        didSet { UserDefaults.standard.set(showsMenuBarArtwork, forKey: Self.menuBarArtworkKey) }
    }

    /// Optional floor and ceiling for the volume slider (off by default).
    var volumeLimits: VolumeLimits {
        didSet {
            Self.store(volumeLimits.min, forKey: Self.volumeMinKey)
            Self.store(volumeLimits.max, forKey: Self.volumeMaxKey)
        }
    }

    // MARK: Start at login

    /// Mirrors `SMAppService.mainApp.status`; re-read with `refreshLaunchAtLogin()` because the
    /// user can change it in System Settings too.
    private(set) var launchAtLogin = false
    /// Set when macOS wants the user to approve the login item in System Settings.
    private(set) var launchAtLoginNeedsApproval = false
    private(set) var launchAtLoginError: String?

    func refreshLaunchAtLogin() {
        let status = SMAppService.mainApp.status
        launchAtLogin = status == .enabled
        launchAtLoginNeedsApproval = status == .requiresApproval
    }

    func setLaunchAtLogin(_ on: Bool) {
        do {
            if on {
                try SMAppService.mainApp.register()
            } else {
                try SMAppService.mainApp.unregister()
            }
            launchAtLoginError = nil
        } catch {
            launchAtLoginError = error.localizedDescription
        }
        refreshLaunchAtLogin()
    }

    func openLoginItemsSettings() {
        SMAppService.openSystemSettingsLoginItems()
    }

    private static func store(_ value: Int?, forKey key: String) {
        if let value {
            UserDefaults.standard.set(value, forKey: key)
        } else {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }

    init() {
        let saved = UserDefaults.standard.string(forKey: Self.hostKey)?.trimmingCharacters(in: .whitespaces)
        // Assign the @Observable macro's backing storage directly: going through `host`'s
        // generated setter would fire `didSet` here (calling `restart()` once), and then the
        // explicit `restart()` below would run a second time, starting and immediately
        // replacing a SpeakerStore.
        _host = (saved?.isEmpty == false) ? saved : nil
        _showsMenuBarArtwork = UserDefaults.standard.object(forKey: Self.menuBarArtworkKey) as? Bool ?? true
        _volumeLimits = VolumeLimits(min: UserDefaults.standard.object(forKey: Self.volumeMinKey) as? Int,
                                     max: UserDefaults.standard.object(forKey: Self.volumeMaxKey) as? Int)
        restart()
    }

    func connect(to host: String) {
        self.host = host
    }

    /// Clears every stored preference and returns to the first-run setup screen.
    func reset() {
        let domain = Bundle.main.bundleIdentifier ?? "com.fvoska.kefnow"
        UserDefaults.standard.removePersistentDomain(forName: domain)
        UserDefaults.standard.removeObject(forKey: Self.hostKey)
        showsMenuBarArtwork = true
        volumeLimits = .none
        try? SMAppService.mainApp.unregister()
        refreshLaunchAtLogin()
        host = nil
    }

    func restart() {
        store?.stop()
        guard let host, !host.isEmpty else {
            store = nil
            return
        }
        let newStore = SpeakerStore(api: KefClient(host: host))
        newStore.start()
        store = newStore
    }
}
