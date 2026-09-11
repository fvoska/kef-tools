import SwiftUI
import KefKit

struct TransportView: View {
    let store: SpeakerStore

    var body: some View {
        let transport = store.nowPlaying.transport
        VStack(spacing: 6) {
            HStack(spacing: 24) {
                Spacer()
                button("backward.fill", enabled: transport.previous) { await store.previous() }
                button(playPauseIcon, enabled: transport.playPause) { await store.playPause() }
                    .font(.title)
                button("forward.fill", enabled: transport.next) { await store.next() }
                Spacer()
            }
            .font(.title2)
            // Always reserve the caption line so the buttons do not move when the hint toggles.
            Text(transport.hint ?? " ")
                .font(.caption)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                .opacity(transport.hint == nil ? 0 : 1)
        }
    }

    private var playPauseIcon: String {
        store.nowPlaying.state == .playing ? "pause.fill" : "play.fill"
    }

    private func button(_ symbol: String, enabled: Bool, action: @escaping () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            Image(systemName: symbol)
        }
        .buttonStyle(.borderless)
        .disabled(!enabled)
    }
}
