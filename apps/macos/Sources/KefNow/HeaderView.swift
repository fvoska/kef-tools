import SwiftUI
import KefKit

struct HeaderView: View {
    let store: SpeakerStore
    @Binding var showSettings: Bool
    @Binding var hoverHint: String?

    var body: some View {
        HStack(spacing: 8) {
            // Green while the speaker is on; the ring mirrors the LED colour of the active input.
            ZStack {
                Circle()
                    .stroke(ledColor, lineWidth: 2)
                    .overlay(Circle().stroke(Color.primary.opacity(0.18), lineWidth: 0.5).padding(-1))
                    .frame(width: 12, height: 12)
                Circle()
                    .fill(dotColor)
                    .frame(width: 6, height: 6)
            }
            .contentShape(Rectangle())
            .hoverHint(statusText, into: $hoverHint)
            Text(store.deviceName.isEmpty ? "KEF Now" : store.deviceName)
                .font(.headline)
                .lineLimit(1)
            Spacer()
            Button {
                showSettings.toggle()
            } label: {
                // Filled + tinted while Settings is open, so it reads as "back to the player".
                Image(systemName: showSettings ? "gearshape.fill" : "gearshape")
                    .foregroundStyle(showSettings ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
                    .padding(3)
                    .background(
                        RoundedRectangle(cornerRadius: 5)
                            .fill(showSettings ? Color.accentColor.opacity(0.18) : Color.clear)
                    )
            }
            .buttonStyle(.borderless)
            .hoverHint(showSettings ? "Back to the player" : "Settings", into: $hoverHint)
            Button {
                Task { await store.togglePower() }
            } label: {
                // Solid badge: a thin green stroke was hard to see on the light material.
                Image(systemName: "power")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 20, height: 20)
                    .background(Circle().fill(store.isStandby ? Color.gray.opacity(0.6) : Color.green))
            }
            .buttonStyle(.borderless)
            .hoverHint(store.isStandby ? "Turn the speaker on" : "Put the speaker in standby", into: $hoverHint)
        }
    }

    private var dotColor: Color {
        switch store.connection {
        case .connected: return store.isStandby ? .gray : .green
        case .connecting: return .gray
        case .reconnecting: return .orange
        }
    }

    /// LED colours from the LSX II manual §5.4 "LED Indications": standby amber, Wi-Fi white,
    /// Spotify Connect green, Bluetooth blue, TV light blue, Optical purple, USB pink, AUX yellow.
    private var ledColor: Color {
        if store.isStandby { return .orange }
        if store.nowPlaying.serviceID == "spotify" { return .green }
        switch store.source.raw {
        case "wifi": return .white
        case "bluetooth": return .blue
        case "tv": return Color(red: 0.45, green: 0.75, blue: 1.0)
        case "optic": return .purple
        case "usb": return .pink
        case "analog": return .yellow
        case "coaxial": return Color(red: 1.0, green: 0.5, blue: 0.7)
        default: return .clear
        }
    }

    private var ledName: String {
        if store.isStandby { return "amber" }
        if store.nowPlaying.serviceID == "spotify" { return "green" }
        switch store.source.raw {
        case "wifi": return "white"
        case "bluetooth": return "blue"
        case "tv": return "light blue"
        case "optic": return "purple"
        case "usb": return "pink"
        case "analog": return "yellow"
        default: return "off"
        }
    }

    private var statusText: String {
        switch store.connection {
        case .connected: return store.isStandby ? "Speaker in standby (LED amber)" : "Connected · \(store.sourceDisplayName), LED \(ledName)"
        case .connecting: return "Connecting…"
        case .reconnecting(let reason): return "Reconnecting: \(reason)"
        }
    }
}
