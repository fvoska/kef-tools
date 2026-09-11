import SwiftUI
import KefKit

/// Discovered KEF speakers with a "Use" button each. Starts searching when shown.
struct SpeakerPickerView: View {
    let discovery: SpeakerDiscovery
    let currentHost: String?
    let onPick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(discovery.speakers) { speaker in
                HStack(spacing: 8) {
                    Image(systemName: "hifispeaker.2")
                        .foregroundStyle(.secondary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(speaker.name)
                        Text("\(speaker.model) · \(speaker.host)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if speaker.host == currentHost {
                        Image(systemName: "checkmark")
                            .foregroundStyle(.secondary)
                    } else {
                        Button("Use") { onPick(speaker.host) }
                    }
                }
            }
            if discovery.isSearching {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text(discovery.speakers.isEmpty ? "Searching for speakers…" : "Still searching…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            } else if discovery.speakers.isEmpty {
                Text("No speakers found. Enter the address below.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: discovery.speakers.map(\.host) + [discovery.isSearching ? "searching" : "idle"])
        .onAppear { discovery.start() }
        .onDisappear { discovery.stop() }
    }
}
