import SwiftUI
import KefKit

/// One button per input the speaker offers. The active input is tinted with its LED colour.
/// Selecting an input while the speaker is in standby wakes it into that input.
struct SourcesView: View {
    let store: SpeakerStore
    @Binding var hoverHint: String?

    var body: some View {
        HStack(spacing: 6) {
            ForEach(store.availableSources, id: \.raw) { source in
                button(for: source)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func button(for source: PhysicalSource) -> some View {
        let isActive = source == store.source && !store.isStandby
        let name = source.kind == .network ? store.networkMedium.displayName : source.displayName
        return Button {
            Task { await store.selectSource(source) }
        } label: {
            VStack(spacing: 3) {
                Image(systemName: source.kind.symbol)
                    .font(.system(size: 15, weight: .medium))
                    .frame(height: 18)
                Text(name)
                    .font(.caption2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
            .foregroundStyle(isActive ? .primary : .secondary)
            .background(
                RoundedRectangle(cornerRadius: 7)
                    .fill(isActive ? source.kind.ledColor.opacity(0.28) : Color.primary.opacity(0.05))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 7)
                    .stroke(isActive ? source.kind.ledColor : Color.clear, lineWidth: 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: 7))
        }
        .buttonStyle(.plain)
        // The speaker misbehaves when inputs change in quick succession, so the row is
        // held for a moment after every switch.
        .disabled(store.isSwitchingSource && !isActive)
        .opacity(store.isSwitchingSource && !isActive ? 0.5 : 1)
        .hoverHint(hint(for: name, isActive: isActive), into: $hoverHint)
    }

    private func hint(for name: String, isActive: Bool) -> String {
        if isActive { return "\(name) is the current input" }
        if store.isSwitchingSource { return "Switching input, one moment" }
        return store.isStandby ? "Turn the speaker on with \(name)" : "Switch to \(name)"
    }
}
