import SwiftUI
import KefKit

struct RootView: View {
    @Bindable var model: AppModel
    @State private var showSettings = false

    var body: some View {
        Group {
            if let store = model.store {
                widget(store)
            } else {
                SetupView(model: model)
            }
        }
        .padding(14)
        .frame(width: 320)
    }

    @ViewBuilder
    private func widget(_ store: SpeakerStore) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HeaderView(store: store, showSettings: $showSettings)
            if showSettings {
                SettingsView(model: model)
                Divider()
            }
            // TASK 7: now playing, transport, volume
            if let error = store.lastError {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .lineLimit(2)
            }
        }
    }
}
