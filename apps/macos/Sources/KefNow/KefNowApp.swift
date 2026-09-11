import SwiftUI
import KefKit

@main
struct KefNowApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        MenuBarExtra("KEF Now", systemImage: "hifispeaker.2") {
            RootView(model: model)
        }
        .menuBarExtraStyle(.window)
    }
}
