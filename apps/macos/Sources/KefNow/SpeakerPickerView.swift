import SwiftUI
import KefKit

/// Discovered KEF speakers with a "Use" button each, plus a Search / Stop control.
/// Searches on its own only when `autoStart` is set (first-run setup); Settings, where a
/// speaker is already connected, waits for the button.
struct SpeakerPickerView: View {
    let discovery: SpeakerDiscovery
    let currentHost: String?
    var autoStart = false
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
            HStack(spacing: 6) {
                if discovery.isSearching {
                    ProgressView().controlSize(.small)
                }
                if let statusText {
                    Text(statusText)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if discovery.isSearching {
                    Button("Stop") { discovery.stop() }
                } else {
                    Button(discovery.hasSearched ? "Search again" : "Search") { discovery.start() }
                }
            }
        }
        .onAppear { if autoStart { discovery.start() } }
        .onDisappear { discovery.stop() }
    }

    private var statusText: String? {
        if discovery.isSearching {
            return discovery.speakers.isEmpty ? "Searching for speakers…" : "Still searching…"
        }
        if !discovery.hasSearched {
            return "Find speakers on the network."
        }
        return discovery.speakers.isEmpty ? "No speakers found. Enter the address below." : nil
    }
}
