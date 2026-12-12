import SwiftUI
import KefKit

struct SetupView: View {
    @Bindable var model: AppModel
    @State private var manualHost: String = ""
    @State private var discovery = SpeakerDiscovery()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Connect to your KEF speaker")
                .font(.headline)
            Text("KEF Now controls a KEF LSX II, LS50 Wireless II or LS60 over your local network.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            SpeakerPickerView(discovery: discovery, currentHost: nil, autoStart: true) { host in
                model.connect(to: host)
            }
            Divider()
            Text("Speaker IP address")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack {
                TextField("192.168.1.22", text: $manualHost)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(connect)
                Button("Connect", action: connect)
                    .disabled(trimmedHost.isEmpty)
            }
        }
    }

    private var trimmedHost: String { manualHost.trimmingCharacters(in: .whitespaces) }

    private func connect() {
        guard !trimmedHost.isEmpty else { return }
        model.connect(to: trimmedHost)
    }
}
