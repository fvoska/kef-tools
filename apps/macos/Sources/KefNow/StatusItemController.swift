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
    private let symbol: NSImage = MenuBarGlyph.image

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

    /// The icon is a side effect of state: each time the cover, the play state or the
    /// setting changes, the status button is redrawn from `model.cover`, the same image the
    /// popover shows. It loads nothing itself. The cover shows only while playing.
    private func renderIcon() {
        withObservationTracking {
            let isPlaying = model.playback?.nowPlaying.state == .playing
            let thumbnail = model.showsMenuBarArtwork && isPlaying ? model.cover.thumbnail : nil
            statusItem.button?.image = thumbnail ?? symbol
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
