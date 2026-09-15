import SwiftUI
import KefKit

/// One place for how an input looks: its SF Symbol and the colour of the speaker's LED
/// while it is active (`LEDPalette`, from the LSX II manual). Shared by the header ring,
/// the now-playing tile and the input buttons.
extension PhysicalSource.Kind {
    var symbol: String {
        switch self {
        case .usb: return "cable.connector"
        case .tv: return "tv"
        case .optical: return "fibrechannel"
        case .coaxial: return "cable.coaxial"
        case .aux: return "cable.connector.horizontal"
        case .bluetooth: return "dot.radiowaves.left.and.right"
        case .network: return "network"
        case .standby, .unknown: return "hifispeaker.2"
        }
    }

    /// `.clear` when the LED is off (standby, unknown input).
    var ledColor: Color {
        switch self {
        case .network: return LEDPalette.white
        case .bluetooth: return LEDPalette.blue
        case .tv: return LEDPalette.lightBlue
        case .optical: return LEDPalette.purple
        case .usb: return LEDPalette.pink
        case .aux: return LEDPalette.yellow
        case .coaxial: return LEDPalette.coaxial
        case .standby, .unknown: return .clear
        }
    }
}
