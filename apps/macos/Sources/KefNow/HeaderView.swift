import SwiftUI
import KefKit

struct HeaderView: View {
    let store: SpeakerStore
    @Binding var showSettings: Bool

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
                .help(statusText)
            Text(store.deviceName.isEmpty ? "KEF Now" : store.deviceName)
                .font(.headline)
                .lineLimit(1)
            Spacer()
            Button {
                showSettings.toggle()
            } label: {
                Image(systemName: "gearshape")
            }
            .buttonStyle(.borderless)
            .help("Speaker address")
            Button {
                Task { await store.togglePower() }
            } label: {
                Image(systemName: "power")
                    .foregroundStyle(store.isStandby ? AnyShapeStyle(.secondary) : AnyShapeStyle(.green))
            }
            .buttonStyle(.borderless)
            .help(store.isStandby ? "Turn the speaker on" : "Put the speaker in standby")
        }
    }

    private var dotColor: Color {
        switch store.connection {
        case .connected: return .green
        case .connecting: return .gray
        case .reconnecting: return .orange
        }
    }

    private var statusText: String {
        switch store.connection {
        case .connected: return "Connected"
        case .connecting: return "Connecting…"
        case .reconnecting(let reason): return "Reconnecting: \(reason)"
        }
    }
}
