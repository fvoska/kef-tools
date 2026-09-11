import AppKit
import Observation

/// Keeps a menu-bar-sized thumbnail of the current cover art. `image` is nil whenever
/// nothing is playing or the source has no artwork, so the label falls back to the
/// speaker symbol.
@MainActor
@Observable
final class MenuBarArtwork {
    static let side: CGFloat = 18

    private(set) var image: NSImage?

    @ObservationIgnored private var currentURL: URL?
    @ObservationIgnored private var loadTask: Task<Void, Never>?

    func update(coverURL: URL?, isPlaying: Bool) {
        let wanted = isPlaying ? coverURL : nil
        guard wanted != currentURL else { return }
        currentURL = wanted
        loadTask?.cancel()
        guard let wanted else {
            image = nil
            return
        }
        loadTask = Task { [weak self] in
            guard let (data, _) = try? await URLSession.shared.data(from: wanted),
                  let source = NSImage(data: data) else { return }
            let thumbnail = Self.thumbnail(source, side: Self.side)
            guard !Task.isCancelled, let self, self.currentURL == wanted else { return }
            self.image = thumbnail
        }
    }

    static func thumbnail(_ source: NSImage, side: CGFloat) -> NSImage {
        let size = NSSize(width: side, height: side)
        let output = NSImage(size: size, flipped: false) { rect in
            NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3).addClip()
            source.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1)
            return true
        }
        output.isTemplate = false
        return output
    }
}
