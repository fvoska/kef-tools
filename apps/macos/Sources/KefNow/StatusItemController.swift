import AppKit
import SwiftUI
import Observation
import KefKit

/// Owns the menu bar item and the popover that replaces SwiftUI's `MenuBarExtra` window.
/// `NSPopover` centres itself on the status item, draws a caret pointing at the icon and
/// slides sideways (keeping the caret on the icon) when it would leave the screen.
@MainActor
final class StatusItemController: NSObject, NSPopoverDelegate {
    private let model: AppModel
    private let statusItem: NSStatusItem
    private let popover = NSPopover()
    private let symbol: NSImage? = {
        let image = NSImage(systemSymbolName: "hifispeaker.2", accessibilityDescription: "KEF Now")
        return image?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular))
    }()

    init(model: AppModel) {
        self.model = model
        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        super.init()

        // The popover is sized from the view's rendered size (see `RootView`), not from
        // `preferredContentSize`: that estimate came out short for wrapped captions in
        // Settings, so the content overflowed and was clipped at both ends.
        let host = NSHostingController(rootView: RootView(model: model) { [popover] size in
            guard size.width > 0, size.height > 0, popover.contentSize != size else { return }
            popover.contentSize = size
        })
        host.sizingOptions = []
        popover.contentSize = NSSize(width: 320, height: 200)
        popover.contentViewController = host
        popover.behavior = .transient
        popover.animates = true
        popover.delegate = self

        if let button = statusItem.button {
            button.target = self
            button.action = #selector(togglePopover)
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        renderIcon()
    }

    // MARK: Icon

    /// Re-reads the observable state each time it changes and pushes the thumbnail (or the
    /// speaker symbol) into the status button. Mirrors the old SwiftUI `MenuBarLabel`.
    private func renderIcon() {
        withObservationTracking {
            let store = model.store
            let isPlaying = store?.nowPlaying.state == .playing
            let coverURL = model.showsMenuBarArtwork ? store?.nowPlaying.coverURL : nil
            model.artwork.update(coverURL: coverURL, isPlaying: isPlaying)
            statusItem.button?.image = model.artwork.image ?? symbol
        } onChange: { [weak self] in
            Task { @MainActor [weak self] in self?.renderIcon() }
        }
    }

    // MARK: Popover

    @objc private func togglePopover() {
        if popover.isShown {
            popover.performClose(nil)
        } else {
            show()
        }
    }

    private func show() {
        guard let button = statusItem.button else { return }
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        button.highlight(true)
        // A UI-element app is not active when its icon is clicked, and activation is
        // asynchronous: activating before `show` left the popover unfocused until the
        // user clicked inside it. Activate after it is on screen and make its window key.
        NSApp.activate(ignoringOtherApps: true)
        popover.contentViewController?.view.window?.makeKey()
    }

    func popoverDidClose(_ notification: Notification) {
        statusItem.button?.highlight(false)
    }
}
