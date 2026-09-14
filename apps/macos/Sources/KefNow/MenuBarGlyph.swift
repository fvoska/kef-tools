import AppKit

/// The menu bar version of the app icon (Support/AppIcon.svg): a cabinet outline with a play
/// mark and an LED dot. Drawn in code as a template image so macOS tints it for light and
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
            let play = NSBezierPath()
            play.move(to: NSPoint(x: 7.2, y: 4.6))
            play.line(to: NSPoint(x: 11.9, y: 7.4))
            play.line(to: NSPoint(x: 7.2, y: 10.2))
            play.close()
            play.fill()
            NSBezierPath(ovalIn: NSRect(x: 8.2, y: 12.6, width: 1.6, height: 1.6)).fill()
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "KEF Now"
        return image
    }()
}
