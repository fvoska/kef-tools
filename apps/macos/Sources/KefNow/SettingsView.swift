import SwiftUI
import KefKit
import RoonKit
import MassKit

struct SettingsView: View {
    @Bindable var model: AppModel
    @State private var draftHost: String = ""
    @State private var testResult: String?
    @State private var discovery = SpeakerDiscovery()
    @State private var confirmingReset = false
    /// Remembered so turning a limit off and on again restores the previous value.
    @State private var lastMin = 0
    @State private var lastMax = 100
    @State private var draftCoreAddress: String = ""
    // Expansion is remembered between openings. Roon starts collapsed: expanding it is
    // what starts Core discovery, like the manual Search for speakers.
    @AppStorage("settingsSection.speaker") private var speakerExpanded = true
    @AppStorage("settingsSection.general") private var generalExpanded = true
    @AppStorage("settingsSection.volume") private var volumeExpanded = true
    @AppStorage("settingsSection.roon") private var roonExpanded = false
    @AppStorage("settingsSection.musicAssistant") private var massExpanded = false
    @AppStorage("settingsSection.log") private var logExpanded = false
    @State private var logCopied = false
    @State private var draftMassURL: String = ""
    @State private var draftMassToken: String = ""
    @State private var massURLError = false
    @State private var massDiscovery = MassDiscovery()

    private var hardMax: Int { model.store?.maxVolume ?? 100 }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SettingsSection("Speaker", summary: model.store?.deviceName, isExpanded: $speakerExpanded) {
                SpeakerPickerView(discovery: discovery, currentHost: model.host) { host in
                    model.host = host
                    draftHost = host
                    testResult = nil
                }
                Divider()
                fieldLabel("Address")
                HStack {
                    TextField("192.168.1.22", text: $draftHost)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit(save)
                    Button("Save", action: save)
                        .disabled(draftHost.trimmingCharacters(in: .whitespaces).isEmpty)
                    Button("Test") { Task { await test() } }
                }
                if let testResult {
                    Text(testResult).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            SettingsSection("General", isExpanded: $generalExpanded) {
                Toggle("Show cover art in the menu bar", isOn: $model.showsMenuBarArtwork)
                    .toggleStyle(.checkbox)
                Toggle("Start KEF Now at login", isOn: Binding(
                    get: { model.launchAtLogin || model.launchAtLoginNeedsApproval },
                    set: { model.setLaunchAtLogin($0) }
                ))
                .toggleStyle(.checkbox)
                if model.launchAtLoginNeedsApproval {
                    HStack(spacing: 6) {
                        Text("Waiting for approval in System Settings.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Button("Open…") { model.openLoginItemsSettings() }
                            .controlSize(.small)
                    }
                }
                if let error = model.launchAtLoginError {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            SettingsSection("Volume", summary: volumeSummary, isExpanded: $volumeExpanded) {
                Text("Optional limits for the slider. It keeps its full width; the knob just stops here.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                limitRow(title: "Lowest", isOn: minEnabled, value: minValue,
                         range: 0...max((model.volumeLimits.max ?? hardMax) - 1, 0))
                limitRow(title: "Highest", isOn: maxEnabled, value: maxValue,
                         range: min((model.volumeLimits.min ?? 0) + 1, hardMax)...hardMax)
                Divider()
                hotkeyRows
            }
            // Roon and Music Assistant share one layout: description, connection inputs,
            // connection status, then the picker that needs the connection.
            SettingsSection("Roon", summary: roonSummary, isExpanded: $roonExpanded) {
                note("Pick the Roon zone that plays to the speaker. Its track info and play, pause, previous and next then come from Roon, and you can drag the progress bar to seek; volume, mute, power and inputs stay on the speaker.")
                fieldLabel("Core address (optional)")
                HStack {
                    TextField("Automatic (SOOD discovery)", text: $draftCoreAddress)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit(saveCoreAddress)
                    Button("Save", action: saveCoreAddress)
                        .disabled(draftCoreAddress.trimmingCharacters(in: .whitespaces) == (model.roonCoreAddress ?? ""))
                }
                ConnectionStatus(color: roonStatusColor, text: model.roon.statusText)
                Picker("Zone", selection: $model.roonZoneID) {
                    Text("Off").tag(String?.none)
                    ForEach(model.roon.zones) { zone in
                        Text(zone.displayName).tag(Optional(zone.id))
                    }
                    if let saved = model.roonZoneID, !model.roon.zones.contains(where: { $0.id == saved }) {
                        Text("Saved zone (unavailable)").tag(Optional(saved))
                    }
                }
            }
            SettingsSection("Music Assistant", summary: massSummary, isExpanded: $massExpanded) {
                massRows
            }
            SettingsSection("Log", isExpanded: $logExpanded) {
                logRows
            }

            footer
        }
        .onChange(of: roonExpanded, initial: true) { _, expanded in
            model.isRoonPanelOpen = expanded
        }
        .onDisappear {
            model.isRoonPanelOpen = false
            massDiscovery.stop()
        }
        .onChange(of: massExpanded, initial: true) { _, expanded in
            // Refresh the status line and the player list each time the section opens.
            if expanded { model.mass.check() }
        }
        .onAppear {
            model.refreshLaunchAtLogin()
            draftHost = model.host ?? ""
            draftCoreAddress = model.roonCoreAddress ?? ""
            draftMassURL = model.massURL
            lastMin = model.volumeLimits.min ?? 0
            lastMax = model.volumeLimits.max ?? hardMax
        }
    }

    // MARK: Section summaries (shown in the header while collapsed)

    private var volumeSummary: String? {
        let limits = model.volumeLimits
        var parts = [limits.min.map { "min \($0)" }, limits.max.map { "max \($0)" }].compactMap { $0 }
        if model.usesVolumeChord { parts.append(VolumeHotkeys.chordDescription) }
        if model.usesVolumeKeys { parts.append("volume keys") }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    private var roonSummary: String? {
        guard let id = model.roonZoneID else { return "Off" }
        return model.roon.zones.first { $0.id == id }?.displayName ?? "Zone saved"
    }

    // MARK: Roon

    private var roonStatusColor: Color {
        switch model.roon.connection {
        case .off: return .gray
        case .searching, .connecting: return .gray
        case .awaitingApproval: return .orange
        case .connected: return .green
        case .reconnecting: return .orange
        }
    }

    private func saveCoreAddress() {
        let trimmed = draftCoreAddress.trimmingCharacters(in: .whitespaces)
        model.roonCoreAddress = trimmed.isEmpty ? nil : trimmed
        draftCoreAddress = trimmed
    }

    // MARK: Music Assistant

    private var massSummary: String? {
        switch model.mass.status {
        case .off: return "Off"
        case .ok(let name): return name
        case .checking: return nil
        default: return "Needs attention"
        }
    }

    @ViewBuilder
    private var massRows: some View {
        note("Over AirPlay the speaker can only stop, and Music Assistant keeps showing \"playing\". With Music Assistant here, play/pause, next and previous on AirPlay go to it instead. Token: in Music Assistant, open your profile → Security → Long-lived access tokens → Create new token.")

        fieldLabel("Address")
        HStack {
            TextField("http://192.168.1.84:8095", text: $draftMassURL)
                .textFieldStyle(.roundedBorder)
                .onSubmit(saveMassURL)
            Button(massDiscovery.isSearching ? "Finding…" : "Find") { massDiscovery.start() }
                .disabled(massDiscovery.isSearching)
            Button("Save", action: saveMassURL)
                .disabled(MassRules.normalizedURL(draftMassURL) == model.massURL)
        }
        if massURLError {
            note("Enter an address like http://192.168.1.84:8095.", color: .orange)
        }
        ForEach(massDiscovery.servers.filter { $0.url != model.massURL }) { server in
            HStack {
                Text("\(server.name) · \(server.url)")
                    .font(.caption)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Spacer()
                Button("Use") {
                    draftMassURL = server.url
                    saveMassURL()
                }
                .controlSize(.small)
            }
        }
        if massDiscovery.hasSearched, !massDiscovery.isSearching, massDiscovery.servers.isEmpty {
            note("No Music Assistant found on the network. Enter its address.")
        }

        fieldLabel("Token")
        HStack {
            SecureField(model.mass.hasToken ? "Token saved (type to replace)" : "Access token", text: $draftMassToken)
                .textFieldStyle(.roundedBorder)
                .onSubmit(saveMassToken)
            Button("Save", action: saveMassToken)
                .disabled(draftMassToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if model.mass.hasToken {
                Button("Remove") { model.mass.setToken("") }
            }
        }

        ConnectionStatus(color: massStatusColor, text: massStatusText)

        if model.mass.isConfigured {
            Picker("Player", selection: $model.massPlayerID) {
                Text(automaticPlayerLabel).tag("")
                ForEach(model.mass.players) { player in
                    Text(player.matches ? "\(player.name) · this speaker" : player.name).tag(player.id)
                }
                if !model.massPlayerID.isEmpty, !model.mass.players.contains(where: { $0.id == model.massPlayerID }) {
                    Text("A player Music Assistant no longer has").tag(model.massPlayerID)
                }
            }
        }
    }

    private var automaticPlayerLabel: String {
        if let match = model.mass.players.first(where: \.matches) { return "Automatic: \(match.name)" }
        return "Automatic: the player at the speaker's address"
    }

    private var massStatusText: String {
        switch model.mass.status {
        case .off:
            if model.mass.hasToken, model.massURL.isEmpty {
                return "Token saved. Now add Music Assistant's address: press Find, or type it, then Save."
            }
            return "Not set up: the speaker stops AirPlay itself."
        case .checking: return "Checking…"
        case .ok(let name): return "Connected. Plays to this speaker as \"\(name)\"."
        case .noPlayer: return "Connected, but no Music Assistant player has this speaker's address."
        case .chosenGone: return "The chosen player is gone from Music Assistant. Pick another, or Automatic."
        case .auth: return "Music Assistant refused the token."
        case .haToken: return "That's a Home Assistant token. Music Assistant needs its own: open Music Assistant → your profile → Security → Long-lived access tokens → Create new token."
        case .unreachable: return "Can't reach Music Assistant at that address."
        case .keychain: return "Couldn't use the keychain to keep the token. KEF Now doesn't store tokens anywhere else."
        }
    }

    private var massStatusColor: Color {
        switch model.mass.status {
        case .off, .checking: return .gray
        case .ok: return .green
        case .noPlayer, .chosenGone: return .orange
        case .auth, .haToken, .unreachable, .keychain: return .red
        }
    }

    /// A caption that wraps: section descriptions and hints.
    private func note(_ text: String, color: Color = .secondary) -> some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func saveMassURL() {
        let url = MassRules.normalizedURL(draftMassURL)
        guard url.isEmpty || MassRules.isValidURL(url) else {
            massURLError = true
            return
        }
        massURLError = false
        draftMassURL = url
        model.massURL = url
    }

    private func saveMassToken() {
        let token = draftMassToken.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty else { return }
        if model.mass.setToken(token) { draftMassToken = "" }
    }

    // MARK: Log

    @ViewBuilder
    private var logRows: some View {
        note("What KEF Now did and what the speaker answered, newest \(ActivityLog.shared.limit) lines: \(model.logFile.path(percentEncoded: false).replacingOccurrences(of: NSHomeDirectory(), with: "~"))")
        HStack {
            Button("Open log") { model.openLog() }
            Button(logCopied ? "Copied" : "Copy log") {
                model.copyLog()
                logCopied = true
                Task {
                    try? await Task.sleep(for: .seconds(2))
                    logCopied = false
                }
            }
            Button("Show in Finder") { model.revealLog() }
        }
    }

    /// The small label above a text field.
    private func fieldLabel(_ text: String) -> some View {
        Text(text).font(.caption).foregroundStyle(.secondary)
    }

    // MARK: Volume limits

    private func limitRow(title: String, isOn: Binding<Bool>, value: Binding<Int>, range: ClosedRange<Int>) -> some View {
        // Typed values are clamped into `range` by the binding's setter when committed.
        let clamped = Binding<Int>(
            get: { value.wrappedValue },
            set: { value.wrappedValue = min(max($0, range.lowerBound), range.upperBound) }
        )
        return HStack {
            Toggle(title, isOn: isOn).toggleStyle(.checkbox)
            Spacer()
            HStack(spacing: 4) {
                TextField("", value: clamped, format: .number)
                    .textFieldStyle(.roundedBorder)
                    .multilineTextAlignment(.trailing)
                    .font(.body.monospacedDigit())
                    .frame(width: 46)
                Stepper("", value: clamped, in: range).labelsHidden()
            }
            .disabled(!isOn.wrappedValue)
            .opacity(isOn.wrappedValue ? 1 : 0.5)
        }
    }

    // MARK: Volume hotkeys

    @ViewBuilder
    private var hotkeyRows: some View {
        Text("Keys that change the speaker's own volume, not the Mac's output level. Use either, both or neither.")
            .font(.caption)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)

        Toggle("Shortcut \(VolumeHotkeys.chordDescription)", isOn: $model.usesVolumeChord)
            .toggleStyle(.checkbox)
        if let error = model.hotkeys.chordError {
            hotkeyError(error)
        }

        Toggle("Volume keys on the keyboard", isOn: $model.usesVolumeKeys)
            .toggleStyle(.checkbox)
        if let error = model.hotkeys.keysError {
            hotkeyError(error) {
                Button("Open…") { model.hotkeys.openAccessibilitySettings() }
                    .controlSize(.small)
            }
        } else if let warning = model.hotkeys.keysWarning {
            hotkeyError(warning)
        }

        HStack {
            Text("Step")
            Spacer()
            HStack(spacing: 4) {
                TextField("", value: stepValue, format: .number)
                    .textFieldStyle(.roundedBorder)
                    .multilineTextAlignment(.trailing)
                    .font(.body.monospacedDigit())
                    .frame(width: 46)
                Stepper("", value: stepValue, in: VolumeStep.range).labelsHidden()
            }
            .disabled(!model.usesVolumeChord && !model.usesVolumeKeys)
            .opacity(model.usesVolumeChord || model.usesVolumeKeys ? 1 : 0.5)
        }
    }

    @ViewBuilder
    private func hotkeyError(_ message: String, @ViewBuilder action: () -> some View = { EmptyView() }) -> some View {
        HStack(spacing: 6) {
            Text(message)
                .font(.caption)
                .foregroundStyle(.orange)
                .fixedSize(horizontal: false, vertical: true)
            action()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var stepValue: Binding<Int> {
        Binding(
            get: { model.volumeStep },
            set: { model.volumeStep = min(max($0, VolumeStep.range.lowerBound), VolumeStep.range.upperBound) }
        )
    }

    private var minEnabled: Binding<Bool> {
        Binding(
            get: { model.volumeLimits.min != nil },
            set: { on in
                if on {
                    model.volumeLimits.min = min(lastMin, (model.volumeLimits.max ?? hardMax) - 1)
                } else {
                    lastMin = model.volumeLimits.min ?? lastMin
                    model.volumeLimits.min = nil
                }
            }
        )
    }

    private var maxEnabled: Binding<Bool> {
        Binding(
            get: { model.volumeLimits.max != nil },
            set: { on in
                if on {
                    model.volumeLimits.max = max(lastMax, (model.volumeLimits.min ?? 0) + 1)
                } else {
                    lastMax = model.volumeLimits.max ?? lastMax
                    model.volumeLimits.max = nil
                }
            }
        )
    }

    private var minValue: Binding<Int> {
        Binding(
            get: { model.volumeLimits.min ?? lastMin },
            set: { lastMin = $0; model.volumeLimits.min = $0 }
        )
    }

    private var maxValue: Binding<Int> {
        Binding(
            get: { model.volumeLimits.max ?? lastMax },
            set: { lastMax = $0; model.volumeLimits.max = $0 }
        )
    }

    // MARK: Footer

    @ViewBuilder
    private var footer: some View {
        if confirmingReset {
            VStack(alignment: .leading, spacing: 6) {
                Text("Forget the speaker and all settings? The setup screen appears again.")
                    .font(.caption)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                HStack {
                    Button("Cancel") { confirmingReset = false }
                    Button("Reset", role: .destructive) {
                        confirmingReset = false
                        model.reset()
                    }
                    .tint(.red)
                }
            }
        } else {
            HStack {
                Button("Reset KEF Now…") { confirmingReset = true }
                    .help("Forgets the speaker and every setting; the setup screen appears again.")
                Spacer()
                Button("Quit") { NSApplication.shared.terminate(nil) }
                    .keyboardShortcut("q")
            }
        }
    }

    // MARK: Speaker address

    private func save() {
        let trimmed = draftHost.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        model.host = trimmed
        testResult = nil
    }

    private func test() async {
        let host = draftHost.trimmingCharacters(in: .whitespaces)
        let client = KefClient(host: host)
        do {
            let json = try await client.getData(path: KefPath.deviceName)
            testResult = "OK: \(json[0]["string_"].stringValue ?? "unnamed speaker")"
        } catch {
            testResult = "Failed: \(String(describing: error))"
        }
    }
}

/// A connection's state: a coloured dot and a line of text. Roon and Music Assistant show
/// theirs in the same place, under the inputs it is about.
struct ConnectionStatus: View {
    let color: Color
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 6) {
            // Level with the first line of the caption, also when the text wraps.
            Circle().fill(color).frame(width: 6, height: 6).padding(.top, 4)
            Text(text)
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// A titled, lightly boxed group of settings. The header toggles the box; while
/// collapsed it can show a one-line summary of the section's state.
struct SettingsSection<Content: View>: View {
    let title: String
    var summary: String?
    @Binding var isExpanded: Bool
    @ViewBuilder let content: Content

    init(_ title: String, summary: String? = nil, isExpanded: Binding<Bool>, @ViewBuilder content: () -> Content) {
        self.title = title
        self.summary = summary
        self._isExpanded = isExpanded
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                isExpanded.toggle()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .rotationEffect(.degrees(isExpanded ? 90 : 0))
                        .frame(width: 10)
                    Text(title.uppercased())
                        .font(.caption2.weight(.semibold))
                        .kerning(0.5)
                    Spacer()
                    if !isExpanded, let summary, !summary.isEmpty {
                        Text(summary)
                            .font(.caption2)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
                .foregroundStyle(.secondary)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(isExpanded ? "Collapse \(title)" : "Expand \(title)")
            if isExpanded {
                VStack(alignment: .leading, spacing: 8) {
                    content
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(.quaternary.opacity(0.5))
                )
            }
        }
    }
}
