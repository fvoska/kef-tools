import SwiftUI
import KefKit
import RoonKit

/// Title, artist, album, cover and progress from `model.playback` (the Roon zone when it
/// is selected and available, otherwise the speaker). Loading and the physical-input
/// artwork still come from the speaker store.
struct NowPlayingView: View {
    let store: SpeakerStore
    let model: AppModel
    /// Position under the pointer while the scrubber is dragged.
    @State private var draggingMs: Int?
    /// Left time label counts down to the end of the track instead of up; toggled by clicking it.
    @AppStorage("progressCountdown") private var countsDown = false

    private var playback: PlaybackSnapshot? { model.playback }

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

    private var nowPlaying: NowPlaying { playback?.nowPlaying ?? store.nowPlaying }

    private var loaded: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                cover
                VStack(alignment: .leading, spacing: 2) {
                    Text(playback?.headline ?? store.headline)
                        .font(.title3.weight(.semibold))
                        .lineLimit(2)
                    if let artist = nowPlaying.artist {
                        Text(artist).lineLimit(1)
                    }
                    if let album = nowPlaying.album {
                        Text(album).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Text(playback?.sourceLine ?? store.sourceLine)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            if nowPlaying.durationMs > 0 {
                if let playback, playback.elapsedRunsSince != nil {
                    // A clock that is not pushed (Music Assistant's): redrawn each second.
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        progress(elapsed: playback.elapsedMs(at: context.date))
                    }
                } else {
                    progress(elapsed: playback?.elapsedMs ?? store.playTimeMs)
                }
            }
        }
    }

    private func progress(elapsed rawElapsed: Int) -> some View {
        let total = nowPlaying.durationMs
        let elapsed = min(rawElapsed, total)
        return VStack(alignment: .leading, spacing: 8) {
            ScrubberView(elapsedMs: elapsed, totalMs: total, enabled: playback?.canSeek == true,
                         onSeek: { target in Task { await model.seek(toMs: target) } },
                         draggingMs: $draggingMs)
            HStack {
                let shown = min(draggingMs ?? elapsed, total)
                Button {
                    countsDown.toggle()
                } label: {
                    Text(countsDown ? "-" + Self.format(ms: total - shown) : Self.format(ms: shown))
                }
                .buttonStyle(.plain)
                .help(countsDown ? "Time remaining. Click to show elapsed time." : "Elapsed time. Click to show time remaining.")
                Spacer()
                Text(Self.format(ms: total))
            }
            .font(.caption2.monospacedDigit())
            .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var cover: some View {
        if store.nowPlaying.isPhysicalInput {
            ZStack {
                Color.secondary.opacity(0.15)
                Image(systemName: store.source.kind.symbol).font(.title2).foregroundStyle(.secondary)
            }
            .frame(width: 72, height: 72)
            .clipShape(RoundedRectangle(cornerRadius: 8))
        } else {
            artwork
        }
    }

    /// From `model.cover`, the same image the menu bar icon shows.
    private var artwork: some View {
        Group {
            if let image = model.cover.image {
                Image(nsImage: image).resizable().aspectRatio(contentMode: .fill)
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
