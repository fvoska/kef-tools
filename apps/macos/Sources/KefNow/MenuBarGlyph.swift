import AppKit

/// The menu bar version of the app icon (Support/AppIcon.svg): an LSX II cabinet outline with
/// its single Uni-Q driver (the tweeter in the middle of the cone) and the LED dot. The Omarchy
/// plugin draws the same geometry (apps/omarchy/fvoska.kef-now/SpeakerIcon.qml). Drawn in code as a template image so macOS tints it for light and
/// dark menu bars and the dimmed state, and so it stays crisp at any scale.
enum MenuBarGlyph {
    static let image: NSImage = {
        let side: CGFloat = 18
        let image = NSImage(size: NSSize(width: side, height: side), flipped: true) { _ in
            NSColor.black.set()
            let stroke: CGFloat = 1.5
            // Geometry matches the 18-unit glyph in the design preview.
            let cabinet = NSBezierPath(roundedRect: NSRect(x: 3, y: 1.75, width: 12, height: 14.5), xRadius: 3, yRadius: 3)
            cabinet.lineWidth = stroke
            cabinet.stroke()
            // Uni-Q: one driver, the tweeter in the centre of the cone.
            let cone = NSBezierPath(ovalIn: NSRect(x: 9 - 3.2, y: 7.4 - 3.2, width: 6.4, height: 6.4))
            cone.lineWidth = 1.2
            cone.stroke()
            NSBezierPath(ovalIn: NSRect(x: 9 - 1.3, y: 7.4 - 1.3, width: 2.6, height: 2.6)).fill()
            NSBezierPath(ovalIn: NSRect(x: 8.2, y: 12.6, width: 1.6, height: 1.6)).fill()
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "KEF Now"
        return image
    }()
}
