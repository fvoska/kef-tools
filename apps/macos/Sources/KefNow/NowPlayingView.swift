import SwiftUI
import KefKit

struct NowPlayingView: View {
    let store: SpeakerStore

    var body: some View {
        Group {
            if store.isReady {
                loaded.transition(.opacity)
            } else {
                placeholder.transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: store.isReady)
    }

    /// Shown until the first now-playing record arrives.
    private var placeholder: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8).fill(Color.secondary.opacity(0.15))
                ProgressView().controlSize(.small)
            }
            .frame(width: 72, height: 72)
            VStack(alignment: .leading, spacing: 4) {
                Text("Loading what is playing")
                    .font(.title3.weight(.semibold))
                    .redacted(reason: .placeholder)
                Text("Artist name")
                    .redacted(reason: .placeholder)
                Text(connectionText)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.top, 2)
            }
            Spacer(minLength: 0)
        }
    }

    private var connectionText: String {
        switch store.connection {
        case .connecting: return "Connecting to the speaker…"
        case .connected: return "Waiting for the speaker…"
        case .reconnecting: return "Reconnecting…"
        }
    }

    private var loaded: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                cover
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.headline)
                        .font(.title3.weight(.semibold))
                        .lineLimit(2)
                    if let artist = store.nowPlaying.artist {
                        Text(artist).lineLimit(1)
                    }
                    if let album = store.nowPlaying.album {
                        Text(album).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Text(store.sourceLine)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            if store.nowPlaying.durationMs > 0 {
                let total = store.nowPlaying.durationMs
                let elapsed = min(store.playTimeMs, total)
                ProgressView(value: Double(elapsed), total: Double(total))
                HStack {
                    Text(Self.format(ms: elapsed))
                    Spacer()
                    Text(Self.format(ms: total))
                }
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private var cover: some View {
        if store.nowPlaying.isPhysicalInput {
            ZStack {
                Color.secondary.opacity(0.15)
                Image(systemName: inputSymbol).font(.title2).foregroundStyle(.secondary)
            }
            .frame(width: 72, height: 72)
            .clipShape(RoundedRectangle(cornerRadius: 8))
        } else {
            artwork
        }
    }

    private var inputSymbol: String {
        switch store.source.kind {
        case .usb: return "cable.connector"
        case .tv: return "tv"
        case .optical: return "fibrechannel"
        case .coaxial: return "cable.coaxial"
        case .aux: return "cable.connector.horizontal"
        case .bluetooth: return "dot.radiowaves.left.and.right"
        case .network, .standby, .unknown: return "hifispeaker.2"
        }
    }

    private var artwork: some View {
        AsyncImage(url: store.nowPlaying.coverURL) { phase in
            if let image = phase.image {
                image.resizable().aspectRatio(contentMode: .fill)
            } else {
                ZStack {
                    Color.secondary.opacity(0.15)
                    Image(systemName: "music.note").font(.title2).foregroundStyle(.secondary)
                }
            }
        }
        .frame(width: 72, height: 72)
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    static func format(ms: Int) -> String {
        let seconds = max(ms, 0) / 1000
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}
