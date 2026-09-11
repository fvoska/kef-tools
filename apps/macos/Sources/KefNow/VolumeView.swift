import SwiftUI
import KefKit

struct VolumeView: View {
    let store: SpeakerStore

    var body: some View {
        HStack(spacing: 10) {
            Button {
                Task { await store.toggleMute() }
            } label: {
                Image(systemName: store.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .frame(width: 18)
            }
            .buttonStyle(.borderless)
            .help(store.isMuted ? "Unmute" : "Mute")

            Slider(
                value: Binding(
                    get: { Double(store.volume) },
                    set: { store.setVolume(Int($0.rounded())) }
                ),
                in: 0...Double(max(store.maxVolume, 1)),
                step: 1
            )

            Text("\(store.volume)")
                .font(.body.monospacedDigit())
                .frame(width: 30, alignment: .trailing)
        }
    }
}
