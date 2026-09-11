import SwiftUI

/// Tooltips (`.help`) are unreliable inside the menu bar window, so icon buttons also
/// publish a hint while hovered; the header shows it in place of the speaker name.
extension View {
    func hoverHint(_ text: String, into hint: Binding<String?>) -> some View {
        self
            .help(text)
            .onHover { hovering in
                if hovering {
                    hint.wrappedValue = text
                } else if hint.wrappedValue == text {
                    hint.wrappedValue = nil
                }
            }
    }
}
