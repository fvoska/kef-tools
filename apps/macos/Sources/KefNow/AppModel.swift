import AppKit
import Foundation
import Observation
import ServiceManagement
import KefKit
import RoonKit
import MassKit

@MainActor
@Observable
final class AppModel {
    static let hostKey = "kefHost"
    static let menuBarArtworkKey = "menuBarArtwork"
    static let volumeMinKey = "volumeMin"
    static let volumeMaxKey = "volumeMax"
    static let volumeStepKey = "volumeStep"
    static let volumeChordKey = "volumeChord"
    static let volumeKeysKey = "volumeKeys"
    static let roonZoneKey = "roonZoneID"
    static let roonCoreAddressKey = "roonCoreAddress"
    static let roonTokensKey = "roonTokens"
    static let massURLKey = "musicAssistantURL"
    static let massPlayerKey = "musicAssistantPlayer"

    /// nil until the user picks or enters a speaker (first-run setup screen).
    var host: String? {
        didSet {
            guard host != oldValue else { return }
            if let host, !host.isEmpty {
                UserDefaults.standard.set(host, forKey: Self.hostKey)
            } else {
                UserDefaults.standard.removeObject(forKey: Self.hostKey)
            }
            ActivityLog.shared.info("speaker \(host ?? "(none)")")
            restart()
            mass.host = host
        }
    }

    /// nil while no host is configured.
    private(set) var store: SpeakerStore?

    /// The cover of what plays: one image for both the popover and the menu bar icon.
    let cover = CoverArt()

    /// Feeds `cover` the cover URL of whatever `playback` resolved to (Roon or the speaker),
    /// again each time it changes. The only place a cover is asked for.
    private func followCover() {
        withObservationTracking {
            cover.show(playback?.nowPlaying.coverURL)
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in self?.followCover() }
        }
    }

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
            ActivityLog.shared.info("Roon zone: \(roonZoneID ?? "off")")
            roon.selectedZoneID = roonZoneID
            updateRoonActivity()
        }
    }

    /// `host[:port]` of the Core; nil = SOOD discovery. Callers pass a trimmed, non-empty string or nil.
    var roonCoreAddress: String? {
        didSet {
            guard roonCoreAddress != oldValue else { return }
            Self.store(roonCoreAddress, forKey: Self.roonCoreAddressKey)
            ActivityLog.shared.info("Roon Core: \(roonCoreAddress ?? "discovery")")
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

    // MARK: Music Assistant

    /// Transport for AirPlay streams that Music Assistant sends to the speaker. The speaker
    /// can only `stop` those, and MA never hears of it; MA itself can pause, resume and skip.
    let mass: MassStore

    /// `http(s)://host[:port]` of Music Assistant; "" = not set up. Callers pass a value
    /// `MassRules.isValidURL` accepts, or "".
    var massURL: String {
        get { mass.url }
        set {
            guard newValue != mass.url else { return }
            Self.store(newValue.isEmpty ? nil : newValue, forKey: Self.massURLKey)
            ActivityLog.shared.info("Music Assistant: \(newValue.isEmpty ? "(none)" : newValue)")
            let first = mass.url.isEmpty && !mass.hasToken
            mass.url = newValue
            if first { mass.loadToken() }
        }
    }

    /// The Music Assistant player transport goes to; "" = the one at the speaker's address.
    var massPlayerID: String {
        get { mass.playerID }
        set {
            guard newValue != mass.playerID else { return }
            Self.store(newValue.isEmpty ? nil : newValue, forKey: Self.massPlayerKey)
            ActivityLog.shared.info("Music Assistant player: \(newValue.isEmpty ? "matched by IP" : newValue)")
            mass.playerID = newValue
        }
    }

    /// True while Music Assistant may take the transport: set up, and the speaker plays a
    /// network stream it cannot pause itself (AirPlay).
    var massOffersTransport: Bool {
        guard let store, playback?.source == .kef else { return false }
        return mass.offersTransport(source: store.source, nowPlaying: store.nowPlaying)
    }

    // MARK: Playback (Roon zone, Music Assistant or the speaker)

    /// The source that played last. When nothing plays, the widget (and the next play) stays
    /// on it: a pause in Music Assistant must not hand the widget to an idle Roon zone.
    private(set) var lastActiveSource: PlaybackSource?

    /// The last track of a sender stream (Music Assistant over AirPlay), shown as paused
    /// while Music Assistant says its player is paused. The speaker forgets the track as
    /// soon as the stream stops, so without this the widget would show nothing to resume.
    private(set) var heldTrack: KefPlayback?

    /// The sender-stream track while it plays; becomes `heldTrack` when MA pauses it.
    @ObservationIgnored private var lastSenderTrack: KefPlayback?
    @ObservationIgnored private var wasSenderPlaying = false
    /// True while a command of ours is on its way to Music Assistant. Asking MA for its state
    /// then gives the state from before the command (observed 2026-12-14: "playing" 40 ms
    /// after our pause), so the hold decision waits for the command's own answer.
    @ObservationIgnored private var massCommandInFlight = false
    /// The sender-stream title Music Assistant was last asked about, so it is asked once per
    /// track change (for its cover and track), not polled.
    @ObservationIgnored private var massAskedTitle: String?
    /// True from a resume of the held track until the speaker sends real metadata or stops.
    /// The speaker plays before MA's next answer says "playing" (docs/api/senders.md M4, S4),
    /// so meanwhile MA's track is trusted on our own resume.
    private var resumedHeldTrack = false
    /// The speaker's state at the last `followPlayers` run: `heldTrack` is let go only when the
    /// speaker starts to play. Our pause holds the track while the speaker still says
    /// "playing" (its `paused` comes about 40 ms later, observed 2026-12-17).
    @ObservationIgnored private var lastSpeakerState: PlaybackState?

    /// Watches the speaker and the Roon zone, and keeps `lastActiveSource` and `heldTrack`
    /// up to date. Asks Music Assistant once when its stream stops: no polling.
    private func followPlayers() {
        withObservationTracking {
            let nowPlaying = store?.nowPlaying ?? .empty
            let zone = roon.selectedZone
            if let active = PlaybackResolver.activeSource(kef: nowPlaying, roon: zone), active != lastActiveSource {
                lastActiveSource = active
                ActivityLog.shared.info("last active player: \(active == .roon ? "Roon" : "the speaker")")
            }
            guard let store else { return }
            // Roon's own stream is not Music Assistant's: never hold it.
            let roonStream = zone.map { PlaybackResolver.isRoonStream(kef: nowPlaying, roon: $0) } ?? false
            let senderStream = MassRules.isSenderStream(source: store.source, nowPlaying: nowPlaying) && !roonStream
            let startedPlaying = nowPlaying.state == .playing && lastSpeakerState != .playing
            lastSpeakerState = nowPlaying.state
            if nowPlaying.state == .playing {
                // After our resume the speaker has only a placeholder for a while: keep showing
                // the held track until real metadata comes (docs/api/senders.md S4).
                if resumedHeldTrack, !MassRules.isPlaceholder(nowPlaying) {
                    resumedHeldTrack = false
                    if heldTrack != nil {
                        heldTrack = nil
                        ActivityLog.shared.info("released the held track: the speaker has \"\(nowPlaying.title ?? "")\"")
                    }
                } else if startedPlaying, !resumedHeldTrack, heldTrack != nil {
                    heldTrack = nil
                    ActivityLog.shared.info("released the held track: the speaker plays again")
                }
                if senderStream, mass.isConfigured, nowPlaying.title != massAskedTitle {
                    massAskedTitle = nowPlaying.title
                    Task { [mass] in _ = await mass.find() }
                }
                wasSenderPlaying = senderStream
                // With MA's track filled in, so a pause holds the real track, not "cliairplay".
                let track = senderStream
                    ? withMassTrack(KefPlayback(nowPlaying: nowPlaying, elapsedMs: store.playTimeMs,
                                                headline: store.headline, sourceLine: store.sourceLine), store: store)
                    : nil
                // A placeholder (MA's answer not in yet) keeps the last real track of the stream.
                if let track {
                    if !MassRules.isPlaceholder(track.nowPlaying) { lastSenderTrack = track }
                } else {
                    lastSenderTrack = nil
                }
            } else if wasSenderPlaying {
                wasSenderPlaying = false
                resumedHeldTrack = false
                checkHeldTrack()
            }
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in self?.followPlayers() }
        }
    }

    /// Seconds to wait before each check. The speaker reports the stop before Music Assistant
    /// reports the pause (observed 2026-12-14: MA still "playing" 50 ms after the stop).
    private static let holdCheckDelays: [Double] = [1.5, 2]

    /// The sender stream just stopped: hold its track if Music Assistant paused it.
    private func checkHeldTrack() {
        guard mass.isConfigured, !massCommandInFlight, let track = lastSenderTrack else { return }
        Task {
            var player: MassPlayer?
            for delay in Self.holdCheckDelays {
                try? await Task.sleep(for: .seconds(delay))
                // Something plays again, or our own command decides: nothing to check.
                guard store?.nowPlaying.state != .playing, !massCommandInFlight, heldTrack == nil else { return }
                player = await mass.find()
                if player?.state != "playing" { break }
            }
            // MA reports its pause as `idle`, and its queue keeps the item (docs/api/senders.md M1).
            let paused = player?.state == "paused" || (player?.state == "idle" && player?.hasQueueItem == true)
            guard paused, store?.nowPlaying.state != .playing else {
                ActivityLog.shared.info("not holding \"\(track.headline)\": Music Assistant player state is \(player?.state ?? "unknown")")
                return
            }
            var held = track
            held.nowPlaying.state = .paused
            heldTrack = held
            ActivityLog.shared.info("holding \"\(track.headline)\": paused in Music Assistant (\(player?.name ?? ""), \(player?.state ?? ""))")
        }
    }

    /// `kef` with what Music Assistant's player knows: over MA's AirPlay stream the speaker
    /// often has no cover, and after a resume only "cliairplay" for a title.
    private func withMassTrack(_ kef: KefPlayback, store: SpeakerStore) -> KefPlayback {
        guard mass.isConfigured, MassRules.isSenderStream(source: store.source, nowPlaying: kef.nowPlaying) else { return kef }
        if let zone = roon.selectedZone, PlaybackResolver.isRoonStream(kef: store.nowPlaying, roon: zone) { return kef }
        let senderPlaying = kef.nowPlaying.state == .playing && (mass.lastPlayer?.state == "playing" || resumedHeldTrack)
        let filled = MassRules.fill(kef.nowPlaying, with: mass.media, senderPlaying: senderPlaying)
        guard filled != kef.nowPlaying else { return kef }
        var result = kef
        result.nowPlaying = filled
        result.headline = filled.headline(source: store.source)
        return result
    }

    /// MA's player and track when the card shows MA's track over its AirPlay stream: the
    /// titles are the same, and MA plays it, or it is the track held after MA's pause.
    private func massTrack(of kef: KefPlayback, store: SpeakerStore) -> (MassPlayer, MassMedia)? {
        guard mass.isConfigured, let player = mass.lastPlayer, let media = player.media,
              MassRules.isSenderStream(source: store.source, nowPlaying: kef.nowPlaying) else { return nil }
        if let zone = roon.selectedZone, PlaybackResolver.isRoonStream(kef: store.nowPlaying, roon: zone) { return nil }
        let same = { (s: String?) in (s ?? "").trimmingCharacters(in: .whitespaces).lowercased() }
        guard same(kef.nowPlaying.title) == same(media.title) else { return nil }
        guard player.state == "playing" || heldTrack != nil || resumedHeldTrack else { return nil }
        return (player, media)
    }

    /// What the now-playing block and transport row show. nil while no speaker is configured.
    var playback: PlaybackSnapshot? {
        guard let store else { return nil }
        var kef = KefPlayback(nowPlaying: store.nowPlaying, elapsedMs: store.playTimeMs,
                              headline: store.headline, sourceLine: store.sourceLine)
        if let heldTrack, store.nowPlaying.state != .playing || resumedHeldTrack {
            kef = heldTrack
            if store.nowPlaying.state == .playing {
                kef.nowPlaying.state = .playing
                kef.elapsedMs = store.playTimeMs
            }
        }
        kef = withMassTrack(kef, store: store)
        var snapshot = PlaybackResolver.snapshot(kef: kef, roon: roon.selectedZone, core: roon.core,
                                                 lastActive: lastActiveSource)
        if snapshot.source == .kef, let (player, media) = massTrack(of: kef, store: store) {
            // MA's stream: MA's length and clock (from the track's start; the speaker's play
            // time restarts with each stream, docs/api/senders.md M2), and seeking through MA.
            let now = Date()
            let speakerPlays = store.nowPlaying.state == .playing
            snapshot.fromMusicAssistant = true
            snapshot.sourceLine = "Music Assistant · AirPlay"
            if media.durationMs > 0 { snapshot.nowPlaying.durationMs = media.durationMs }
            if let position = MassRules.positionMs(media, state: player.state, now: now) {
                snapshot.elapsedMs = position
                snapshot.elapsedRunsSince = speakerPlays && player.state == "playing" ? now : nil
            }
            snapshot.canSeek = speakerPlays && player.state == "playing" && snapshot.nowPlaying.durationMs > 0
        }
        // With Music Assistant set up, all three buttons work on AirPlay: a press asks MA,
        // and falls back to the speaker when MA isn't the one playing.
        if snapshot.source == .kef, mass.offersTransport(source: store.source, nowPlaying: store.nowPlaying) {
            snapshot.transport = TransportAvailability(previous: true, next: true, playPause: true)
        }
        return snapshot
    }

    // Each goes to the Roon zone while Roon is the source, else to Music Assistant while it
    // plays to the speaker over AirPlay, else to the speaker.

    func playPause() async {
        if playback?.source == .roon { await roon.playPause(); return }
        let pausing = store?.nowPlaying.state == .playing
        let track = lastSenderTrack
        if await viaMusicAssistant(.playPause) {
            // Our own pause went through: hold the track now. The speaker forgets it at once.
            if pausing, let track {
                var paused = track
                paused.nowPlaying.state = .paused
                heldTrack = paused
                ActivityLog.shared.info("holding \"\(track.headline)\": paused in Music Assistant from KEF Now")
            }
            return
        }
        guard let store else { return }
        let available = store.nowPlaying.transport.playPause
        ActivityLog.shared.info("play/pause -> speaker" + (available ? "" : " (not available)"))
        if available { await store.playPause() }
    }

    func next() async {
        if playback?.source == .roon { await roon.next(); return }
        if await viaMusicAssistant(.next) { return }
        guard let store else { return }
        let available = store.nowPlaying.transport.next
        ActivityLog.shared.info("next -> speaker" + (available ? "" : " (not available)"))
        if available { await store.next() }
    }

    func previous() async {
        if playback?.source == .roon { await roon.previous(); return }
        if await viaMusicAssistant(.previous) { return }
        guard let store else { return }
        let available = store.nowPlaying.transport.previous
        ActivityLog.shared.info("previous -> speaker" + (available ? "" : " (not available)"))
        if available { await store.previous() }
    }

    private func viaMusicAssistant(_ command: MassCommand) async -> Bool {
        guard let store else { return false }
        massCommandInFlight = true
        // A resume of the held track, not a pause while it still shows (see `resumedHeldTrack`).
        let resuming = command == .playPause && heldTrack != nil && store.nowPlaying.state != .playing
        // A held track is one MA paused, which it reports as `idle`: resume it all the same.
        let taken = await mass.send(command, source: store.source, nowPlaying: store.nowPlaying,
                                    resumesIdle: heldTrack != nil)
        massCommandInFlight = false
        if taken, resuming { resumedHeldTrack = true }
        // MA no longer has the held track paused (stopped elsewhere, another queue): let go.
        if !taken, heldTrack != nil {
            heldTrack = nil
            ActivityLog.shared.info("released the held track: Music Assistant isn't paused on it")
        }
        return taken
    }

    /// Roon, or Music Assistant while its stream plays; the speaker API has no seek path.
    func seek(toMs ms: Int) async {
        guard let playback, playback.canSeek else { return }
        if playback.fromMusicAssistant {
            _ = await mass.seek(toMs: ms)
        } else {
            await roon.seek(toMs: ms)
        }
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

    // MARK: Volume hotkeys

    /// The two key sources. Both are off until the user switches them on, and each one
    /// works without the other.
    let hotkeys = VolumeHotkeys()
    private let hud = VolumeHUD()

    /// How far one press moves the volume.
    var volumeStep: Int {
        didSet { UserDefaults.standard.set(volumeStep, forKey: Self.volumeStepKey) }
    }

    var usesVolumeChord: Bool {
        didSet {
            guard usesVolumeChord != oldValue else { return }
            UserDefaults.standard.set(usesVolumeChord, forKey: Self.volumeChordKey)
            hotkeys.setChordEnabled(usesVolumeChord)
        }
    }

    var usesVolumeKeys: Bool {
        didSet {
            guard usesVolumeKeys != oldValue else { return }
            UserDefaults.standard.set(usesVolumeKeys, forKey: Self.volumeKeysKey)
            hotkeys.setKeysEnabled(usesVolumeKeys)
        }
    }

    /// Runs one hotkey press. False means the press was not used: the volume keys then stay
    /// with macOS, so the Mac is never left with no way to change its volume.
    private func handleHotkey(_ press: MediaKeyPress) -> Bool {
        guard let store, store.acceptsVolumeWrites else {
            // Only the first press of a hold, so a held key does not fill the log.
            if !press.isRepeat {
                let reason = store == nil ? "no speaker set"
                    : store?.isStandby == true ? "speaker in standby" : "speaker not connected"
                ActivityLog.shared.info("volume keys: \(press.key) left to macOS (\(reason))")
            }
            return false
        }
        switch press.key {
        case .volumeUp, .volumeDown:
            let direction: VolumeDirection = press.key == .volumeUp ? .up : .down
            let next = VolumeStep.next(from: store.volume, direction, step: volumeStep,
                                       limits: volumeLimits, hardMax: store.maxVolume)
            store.setVolume(next)
            showHUD(for: store, volume: next, isMuted: store.isMuted)
        case .mute:
            guard !store.muteHeldBySource else {
                ActivityLog.shared.info("volume keys: mute left to macOS (mute is held by the source)")
                return false
            }
            // `toggleMute` flips its own state at once and puts it back if the write fails.
            // The HUD shows that same intended state instead of waiting for the speaker.
            showHUD(for: store, volume: store.volume, isMuted: !store.isMuted)
            Task { await store.toggleMute() }
        }
        return true
    }

    private func showHUD(for store: SpeakerStore, volume: Int, isMuted: Bool) {
        hud.show(volume: volume, isMuted: isMuted, maxVolume: store.maxVolume,
                 limits: volumeLimits, deviceName: store.deviceName)
    }

    // MARK: Log

    /// `~/Library/Logs/KEF Now/kef-now.log`; see `ActivityLog`.
    var logFile: URL { ActivityLog.shared.fileURL ?? ActivityLog.defaultFile }

    /// Opens the log in the app for `.log` files (Console, unless the user picked another).
    func openLog() {
        ActivityLog.shared.info("log opened")
        ActivityLog.shared.flush()
        NSWorkspace.shared.open(logFile)
    }

    func revealLog() {
        ActivityLog.shared.flush()
        NSWorkspace.shared.activateFileViewerSelecting([logFile])
    }

    func copyLog() {
        ActivityLog.shared.info("log copied to the clipboard")
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(ActivityLog.shared.text, forType: .string)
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
        ActivityLog.shared.attach(file: ActivityLog.defaultFile)
        let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
        ActivityLog.shared.info("KEF Now started (\(appVersion))")
        let saved = UserDefaults.standard.string(forKey: Self.hostKey)?.trimmingCharacters(in: .whitespaces)
        // Assign the @Observable macro's backing storage directly: going through `host`'s
        // generated setter would fire `didSet` here (calling `restart()` once), and then the
        // explicit `restart()` below would run a second time, starting and immediately
        // replacing a SpeakerStore.
        _host = (saved?.isEmpty == false) ? saved : nil
        _showsMenuBarArtwork = UserDefaults.standard.object(forKey: Self.menuBarArtworkKey) as? Bool ?? true
        _volumeLimits = VolumeLimits(min: UserDefaults.standard.object(forKey: Self.volumeMinKey) as? Int,
                                     max: UserDefaults.standard.object(forKey: Self.volumeMaxKey) as? Int)
        _volumeStep = UserDefaults.standard.object(forKey: Self.volumeStepKey) as? Int ?? VolumeStep.defaultStep
        _usesVolumeChord = UserDefaults.standard.bool(forKey: Self.volumeChordKey)
        _usesVolumeKeys = UserDefaults.standard.bool(forKey: Self.volumeKeysKey)
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
        roon = RoonStore(session: RoonSession(extension: .kefNow(version: version),
                                              tokens: UserDefaultsRoonTokenStore(key: Self.roonTokensKey)))
        mass = MassStore(secrets: KeychainSecretStore(service: "tech.voska.kefnow", account: "music-assistant-token",
                                                      label: "KEF Now: Music Assistant token"))
        _roonZoneID = UserDefaults.standard.string(forKey: Self.roonZoneKey)
        let address = UserDefaults.standard.string(forKey: Self.roonCoreAddressKey)?.trimmingCharacters(in: .whitespaces)
        _roonCoreAddress = address?.isEmpty == false ? address : nil
        roon.selectedZoneID = roonZoneID
        mass.host = _host
        mass.playerID = UserDefaults.standard.string(forKey: Self.massPlayerKey) ?? ""
        let massURL = UserDefaults.standard.string(forKey: Self.massURLKey) ?? ""
        if MassRules.isValidURL(massURL) {
            mass.url = massURL
            // Only a Mac that set up Music Assistant is asked for keychain access.
            mass.loadToken()
        }
        restart()
        updateRoonActivity()
        followCover()
        followPlayers()

        hotkeys.onPress = { [weak self] press in self?.handleHotkey(press) ?? false }
        hotkeys.setChordEnabled(usesVolumeChord)
        // No prompt at launch: a permission taken away in System Settings would otherwise
        // open a dialog on every start.
        hotkeys.setKeysEnabled(usesVolumeKeys, prompt: false)
    }

    func connect(to host: String) {
        self.host = host
    }

    /// Clears every stored preference and returns to the first-run setup screen.
    func reset() {
        ActivityLog.shared.info("reset: every setting cleared")
        let domain = Bundle.main.bundleIdentifier ?? "tech.voska.kefnow"
        UserDefaults.standard.removePersistentDomain(forName: domain)
        UserDefaults.standard.removeObject(forKey: Self.hostKey)
        showsMenuBarArtwork = true
        volumeLimits = .none
        volumeStep = VolumeStep.defaultStep
        usesVolumeChord = false
        usesVolumeKeys = false
        roonZoneID = nil
        roonCoreAddress = nil
        roon.stop()
        mass.reset()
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
