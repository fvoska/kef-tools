import SwiftUI
import KefKit

@main
struct KefNowApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        MenuBarExtra {
            RootView(model: model)
        } label: {
            MenuBarLabel(model: model)
        }
        .menuBarExtraStyle(.window)
    }
}

/// Cover art thumbnail while playing, speaker symbol otherwise.
struct MenuBarLabel: View {
    let model: AppModel

    private var coverURL: URL? { model.showsMenuBarArtwork ? model.store?.nowPlaying.coverURL : nil }
    private var isPlaying: Bool { model.store?.nowPlaying.state == .playing }

    var body: some View {
        Group {
            if let image = model.artwork.image {
                Image(nsImage: image)
            } else {
                Image(systemName: "hifispeaker.2")
            }
        }
        .onAppear { model.artwork.update(coverURL: coverURL, isPlaying: isPlaying) }
        .onChange(of: coverURL) { _, _ in model.artwork.update(coverURL: coverURL, isPlaying: isPlaying) }
        .onChange(of: isPlaying) { _, _ in model.artwork.update(coverURL: coverURL, isPlaying: isPlaying) }
        .onChange(of: model.showsMenuBarArtwork) { _, _ in model.artwork.update(coverURL: coverURL, isPlaying: isPlaying) }
    }
}
