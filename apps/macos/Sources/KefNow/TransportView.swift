import SwiftUI
import KefKit

struct TransportView: View {
    let store: SpeakerStore
    @Binding var hoverHint: String?

    var body: some View {
        let transport = store.nowPlaying.transport
        VStack(spacing: 6) {
            HStack(spacing: 24) {
                Spacer()
                button("backward.fill", hint: "Previous track", enabled: transport.previous) { await store.previous() }
                button(playPauseIcon, hint: playPauseHint, enabled: transport.playPause) { await store.playPause() }
                    .font(.title)
                button("forward.fill", hint: "Next track", enabled: transport.next) { await store.next() }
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

    private var playPauseHint: String {
        if store.nowPlaying.state != .playing { return "Play" }
        return store.nowPlaying.controls == nil ? "Stop the stream (resume from the source)" : "Pause"
    }

    private func button(_ symbol: String, hint: String, enabled: Bool, action: @escaping () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            Image(systemName: symbol)
        }
        .buttonStyle(.borderless)
        .disabled(!enabled)
        .hoverHint(enabled ? hint : "\(hint) — not available on this source", into: $hoverHint)
    }
}
