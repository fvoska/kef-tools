import SwiftUI
import KefKit

struct VolumeView: View {
    let store: SpeakerStore
    @Binding var hoverHint: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            row
            Text(store.muteHint ?? " ")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .opacity(store.muteHint == nil ? 0 : 1)
        }
    }

    private var row: some View {
        HStack(spacing: 10) {
            Button {
                Task { await store.toggleMute() }
            } label: {
                Image(systemName: store.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .frame(width: 18)
            }
            .buttonStyle(.borderless)
            .disabled(store.muteHeldBySource)
            .hoverHint(store.muteHeldBySource ? "Unmute from the AirPlay source" : (store.isMuted ? "Unmute" : "Mute"), into: $hoverHint)

            Slider(
                value: Binding(
                    get: { Double(store.volume) },
                    set: { store.setVolume(Int($0.rounded())) }
                ),
                // No `step`: on macOS it draws one tick mark per step, which at 0...100
                // renders as a grey line under the track. The setter rounds to an integer.
                in: 0...Double(max(store.maxVolume, 1))
            )

            Text("\(store.volume)")
                .font(.body.monospacedDigit())
                .frame(width: 30, alignment: .trailing)
        }
    }
}
