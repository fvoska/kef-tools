import AppKit
import Observation
import KefKit

/// The cover art of what is playing: the single source of truth for the popover and the menu
/// bar icon. `AppModel` feeds it the current cover URL; it loads each URL once (with retries)
/// and keeps both the full image and the menu bar thumbnail made from it. The views only read
/// `image` and `thumbnail`, so they always show the same cover, and the icon changes as a side
/// effect of this state changing.
@MainActor
@Observable
final class CoverArt {
    static let thumbnailSide: CGFloat = 18

    /// The URL `image` belongs to, or is being loaded for.
    private(set) var url: URL?
    /// nil while loading, when loading failed, or when there is no cover.
    private(set) var image: NSImage?
    /// `image` at menu bar size.
    private(set) var thumbnail: NSImage?

    @ObservationIgnored private var loadTask: Task<Void, Never>?

    /// Seconds to wait before each try. A failed load used to leave the menu bar on the speaker
    /// glyph until the next track, because the same URL was never asked for again.
    private static let retryDelays: [Double] = [0, 1, 2, 4]

    /// Shows the cover at `newURL`. Does nothing when it is already the current one.
    func show(_ newURL: URL?) {
        guard newURL != url else { return }
        url = newURL
        image = nil
        thumbnail = nil
        loadTask?.cancel()
        guard let newURL else { return }
        loadTask = Task { [weak self] in
            for (attempt, delay) in Self.retryDelays.enumerated() {
                if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                guard !Task.isCancelled else { return }
                switch await Self.load(newURL) {
                case .success(let loaded):
                    guard !Task.isCancelled, let self, self.url == newURL else { return }
                    self.image = loaded
                    self.thumbnail = Self.thumbnail(loaded, side: Self.thumbnailSide)
                    if attempt > 0 { ActivityLog.shared.info("cover loaded on try \(attempt + 1)") }
                    return
                case .failure(let reason):
                    let last = attempt == Self.retryDelays.count - 1
                    ActivityLog.shared.log(last ? .warn : .info,
                                           "cover, try \(attempt + 1) of \(Self.retryDelays.count): \(reason)"
                                               + (last ? "; giving up until the cover changes (\(String(newURL.absoluteString.prefix(300))))" : ""))
                }
            }
        }
    }

    private enum LoadResult {
        case success(NSImage)
        case failure(String)
    }

    private static func load(_ url: URL) async -> LoadResult {
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard status == 200 else { return .failure("HTTP \(status), \(data.count) bytes") }
            guard let image = NSImage(data: data) else { return .failure("not an image (\(data.count) bytes)") }
            return .success(image)
        } catch {
            return .failure(error.localizedDescription)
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
