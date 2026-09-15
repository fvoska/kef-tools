import SwiftUI

/// A progress bar that also accepts a drag (or click) to seek when `enabled`. While the
/// user drags, the bar and the caller's time label follow the pointer; the seek is sent
/// once on release. Looks like `ProgressView(.linear)` when seeking is off.
struct ScrubberView: View {
    /// Elapsed milliseconds from the source.
    let elapsedMs: Int
    let totalMs: Int
    let enabled: Bool
    /// Called on release with the target position in milliseconds.
    let onSeek: (Int) -> Void
    /// Reports the position under the pointer while dragging (nil when idle).
    @Binding var draggingMs: Int?

    @State private var isHovering = false

    private var fraction: Double {
        guard totalMs > 0 else { return 0 }
        return min(max(Double(draggingMs ?? elapsedMs) / Double(totalMs), 0), 1)
    }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.12))
                Capsule().fill(enabled ? Color.accentColor : Color.secondary.opacity(0.6))
                    .frame(width: max(width * fraction, 0))
                if enabled, isHovering || draggingMs != nil {
                    Circle()
                        .fill(Color.accentColor)
                        .frame(width: 10, height: 10)
                        .offset(x: max(min(width * fraction - 5, width - 10), 0))
                        .shadow(radius: 1)
                }
            }
            .frame(height: 4)
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .onHover { isHovering = enabled && $0 }
            .gesture(enabled ? drag(width: width) : nil)
        }
        .frame(height: 14)
        .help(enabled ? "Drag to seek" : "")
    }

    private func drag(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                draggingMs = position(for: value.location.x, width: width)
            }
            .onEnded { value in
                let target = position(for: value.location.x, width: width)
                draggingMs = nil
                onSeek(target)
            }
    }

    private func position(for x: CGFloat, width: CGFloat) -> Int {
        guard width > 0, totalMs > 0 else { return 0 }
        let fraction = min(max(x / width, 0), 1)
        return Int(Double(totalMs) * fraction)
    }
}
