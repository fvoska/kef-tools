import SwiftUI
import KefKit

struct SettingsView: View {
    @Bindable var model: AppModel
    @State private var draftHost: String = ""
    @State private var testResult: String?
    @State private var discovery = SpeakerDiscovery()
    @State private var confirmingReset = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SpeakerPickerView(discovery: discovery, currentHost: model.host) { host in
                model.host = host
                draftHost = host
                testResult = nil
            }
            Divider()
            Text("Speaker address").font(.caption).foregroundStyle(.secondary)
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
            Divider()
            HStack {
                Button("Reset KEF Now…", role: .destructive) { confirmingReset = true }
                Text("Forgets the speaker and shows setup again.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .onAppear { draftHost = model.host ?? "" }
        .alert("Reset KEF Now?", isPresented: $confirmingReset) {
            Button("Reset", role: .destructive) { model.reset() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This forgets the speaker address and all settings. The setup screen appears again.")
        }
    }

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
