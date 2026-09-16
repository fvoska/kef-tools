import Foundation
import Observation
import ServiceManagement
import KefKit
import RoonKit

@MainActor
@Observable
final class AppModel {
    static let hostKey = "kefHost"
    static let menuBarArtworkKey = "menuBarArtwork"
    static let volumeMinKey = "volumeMin"
    static let volumeMaxKey = "volumeMax"
    static let roonZoneKey = "roonZoneID"
    static let roonCoreAddressKey = "roonCoreAddress"
    static let roonTokensKey = "roonTokens"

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

    // MARK: Roon

    /// Zone metadata and transport from the Roon Core; runs while a zone is selected or the
    /// Roon section of Settings is expanded (so the zone dropdown can fill and the pairing
    /// prompt can show). Discovery therefore only runs on demand, like the speaker search.
    let roon: RoonStore

    /// The Roon zone that plays to the speaker; nil = Off (KEF metadata only).
    var roonZoneID: String? {
        didSet {
            guard roonZoneID != oldValue else { return }
            Self.store(roonZoneID, forKey: Self.roonZoneKey)
            roon.selectedZoneID = roonZoneID
            updateRoonActivity()
        }
    }

    /// `host[:port]` of the Core; nil = SOOD discovery. Callers pass a trimmed, non-empty string or nil.
    var roonCoreAddress: String? {
        didSet {
            guard roonCoreAddress != oldValue else { return }
            Self.store(roonCoreAddress, forKey: Self.roonCoreAddressKey)
            if roon.isActive { roon.restart(manualAddress: roonCoreAddress) }
        }
    }

    /// True while the Roon section of Settings is expanded; drives the Roon session together with `roonZoneID`.
    var isRoonPanelOpen = false {
        didSet { updateRoonActivity() }
    }

    private func updateRoonActivity() {
        let wanted = roonZoneID != nil || isRoonPanelOpen
        if wanted, !roon.isActive {
            roon.start(manualAddress: roonCoreAddress)
        } else if !wanted, roon.isActive {
            roon.stop()
        }
    }

    // MARK: Playback (Roon zone or the speaker)

    /// What the now-playing block and transport row show. nil while no speaker is configured.
    var playback: PlaybackSnapshot? {
        guard let store else { return nil }
        let kef = KefPlayback(nowPlaying: store.nowPlaying, elapsedMs: store.playTimeMs,
                              headline: store.headline, sourceLine: store.sourceLine)
        return PlaybackResolver.snapshot(kef: kef, roon: roon.selectedZone, core: roon.core)
    }

    func playPause() async {
        if playback?.source == .roon { await roon.playPause() } else { await store?.playPause() }
    }

    func next() async {
        if playback?.source == .roon { await roon.next() } else { await store?.next() }
    }

    func previous() async {
        if playback?.source == .roon { await roon.previous() } else { await store?.previous() }
    }

    /// Only Roon can seek; the speaker API has no seek path.
    func seek(toMs ms: Int) async {
        guard playback?.canSeek == true else { return }
        await roon.seek(toMs: ms)
    }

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

    private static func store(_ value: (some Any)?, forKey key: String) {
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
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
        roon = RoonStore(session: RoonSession(extension: .kefNow(version: version),
                                              tokens: UserDefaultsRoonTokenStore(key: Self.roonTokensKey)))
        _roonZoneID = UserDefaults.standard.string(forKey: Self.roonZoneKey)
        let address = UserDefaults.standard.string(forKey: Self.roonCoreAddressKey)?.trimmingCharacters(in: .whitespaces)
        _roonCoreAddress = address?.isEmpty == false ? address : nil
        roon.selectedZoneID = roonZoneID
        restart()
        updateRoonActivity()
    }

    func connect(to host: String) {
        self.host = host
    }

    /// Clears every stored preference and returns to the first-run setup screen.
    func reset() {
        let domain = Bundle.main.bundleIdentifier ?? "tech.voska.kefnow"
        UserDefaults.standard.removePersistentDomain(forName: domain)
        UserDefaults.standard.removeObject(forKey: Self.hostKey)
        showsMenuBarArtwork = true
        volumeLimits = .none
        roonZoneID = nil
        roonCoreAddress = nil
        roon.stop()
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
