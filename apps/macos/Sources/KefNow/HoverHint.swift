import SwiftUI

/// Tooltip for icon buttons. The `hint` binding is kept so callers can still react to
/// hover, but the header no longer swaps its title (that was distracting).
extension View {
    func hoverHint(_ text: String, into hint: Binding<String?>) -> some View {
        self.help(text)
    }
}
