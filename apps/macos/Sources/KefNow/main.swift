import AppKit

/// KEF Now has no windows of its own: the menu bar item and its popover live in
/// `StatusItemController`, and the SwiftUI views are hosted inside that popover.
///
/// It used to run the SwiftUI app lifecycle, with `Settings { EmptyView() }` as the one
/// scene an `App` must have. macOS opens that sole scene at launch, so every start showed
/// a blank "KEF Now Settings" window (observed 2026-09-16, on builds from before the
/// volume hotkeys as well). The AppKit lifecycle has no scenes, so nothing opens; the
/// SwiftUI views are unaffected, because they are hosted, not owned by an `App`.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var model: AppModel?
    private var statusItem: StatusItemController?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let model = AppModel()
        self.model = model
        statusItem = StatusItemController(model: model)
    }
}

// The delegate is set here rather than with `@main` on the class: `@main` on an
// `NSApplicationDelegate` runs `NSApplicationMain`, which takes the delegate from the main
// nib. This app has no nib, so `NSApp.delegate` stayed nil, `applicationDidFinishLaunching`
// never ran and no status item was made (observed 2026-09-16).
//
// `NSApplication.delegate` is a weak reference, so `delegate` below is a global and keeps
// it alive. Top-level code runs on the main thread but is not main-actor isolated, hence
// `assumeIsolated`.
let delegate = MainActor.assumeIsolated { AppDelegate() }
let application = NSApplication.shared
application.delegate = delegate
application.run()
