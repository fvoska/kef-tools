import SwiftUI
import KefKit

struct SettingsView: View {
    @Bindable var model: AppModel
    @State private var draftHost: String = ""
    @State private var testResult: String?
    @State private var discovery = SpeakerDiscovery()
    @State private var confirmingReset = false
    /// Remembered so turning a limit off and on again restores the previous value.
    @State private var lastMin = 0
    @State private var lastMax = 100

    private var hardMax: Int { model.store?.maxVolume ?? 100 }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SettingsSection("Speaker") {
                SpeakerPickerView(discovery: discovery, currentHost: model.host) { host in
                    model.host = host
                    draftHost = host
                    testResult = nil
                }
                Divider()
                Text("Address").font(.caption).foregroundStyle(.secondary)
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

            SettingsSection("Volume") {
                Text("Optional limits for the slider. It keeps its full width; the knob just stops here.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                limitRow(title: "Lowest", isOn: minEnabled, value: minValue,
                         range: 0...max((model.volumeLimits.max ?? hardMax) - 1, 0))
                limitRow(title: "Highest", isOn: maxEnabled, value: maxValue,
                         range: min((model.volumeLimits.min ?? 0) + 1, hardMax)...hardMax)
            }

            SettingsSection("General") {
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

            footer
        }
        .onAppear {
            model.refreshLaunchAtLogin()
            draftHost = model.host ?? ""
            lastMin = model.volumeLimits.min ?? 0
            lastMax = model.volumeLimits.max ?? hardMax
        }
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

/// A titled, lightly boxed group of settings.
struct SettingsSection<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title.uppercased())
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
                .kerning(0.5)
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
