import SwiftUI

/// LED colours of the LSX II / LSX II LT, sampled from the swatches in KEF's LSX II
/// manual, section 17.4 "LED Indicators" (LSX_II_Product_Manual_EN_v9.pdf, pages 90–92),
/// on 2026-09-11. Print swatches, so they approximate the real LED, but they are KEF's
/// own choice of hue: pink is a pale pink, purple leans magenta, light blue is a teal.
enum LEDPalette {
    static let amber = Color(hex: 0xEE8F49)      // standby
    static let white = Color(hex: 0xFFFFFF)      // Wi-Fi / network
    static let green = Color(hex: 0x5ABB75)      // Spotify Connect
    static let blue = Color(hex: 0x0071AC)       // Bluetooth
    static let lightBlue = Color(hex: 0x37B7B7)  // TV (HDMI)
    static let purple = Color(hex: 0xBF70A5)     // Optical
    static let pink = Color(hex: 0xEEBED0)       // USB
    static let yellow = Color(hex: 0xFFF000)     // AUX
    static let red = Color(hex: 0xCA3A39)        // system error (not a source)
    /// Coaxial exists only on the LS50 Wireless II, whose top panel lights a white icon per
    /// source instead of a coloured LED. No KEF colour exists; this one is the app's own.
    static let coaxial = Color(hex: 0xFF80B3)
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}
