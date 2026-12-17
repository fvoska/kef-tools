import SwiftUI
import KefKit
import RoonKit

/// Play/pause, previous and next for whichever source `model.playback` resolved to:
/// the Roon zone's transport, Music Assistant's (AirPlay), or the speaker's.
struct TransportView: View {
    let model: AppModel
    @Binding var hoverHint: String?

    private var nowPlaying: NowPlaying { model.playback?.nowPlaying ?? .empty }

    var body: some View {
        let transport = model.playback?.transport ?? .none
        VStack(spacing: 6) {
            HStack(spacing: 24) {
                Spacer()
                button("backward.fill", hint: "Previous track", enabled: transport.previous) { await model.previous() }
                button(playPauseIcon, hint: playPauseHint, enabled: transport.playPause) { await model.playPause() }
                    .font(.title)
                button("forward.fill", hint: "Next track", enabled: transport.next) { await model.next() }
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
        nowPlaying.state == .playing ? "pause.fill" : "play.fill"
    }

    private var playPauseHint: String {
        if nowPlaying.state != .playing { return "Play" }
        if model.massOffersTransport { return "Pause (through Music Assistant)" }
        return nowPlaying.controls == nil ? "Stop the stream (resume from the source)" : "Pause"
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
