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
        .animation(.easeInOut(duration: 0.22), value: layoutKey)
        .onChange(of: model.host) { _, newValue in
            if newValue == nil { showSettings = false }
        }
    }

    /// Everything whose appearance or disappearance should animate.
    private var layoutKey: [Bool] {
        let store = model.store
        return [
            model.host != nil,
            showSettings,
            store?.isStandby ?? false,
            store?.isReady ?? false,
            store?.lastError != nil,
            store?.nowPlaying.transport.hint != nil,
            store?.muteHint != nil,
        ]
    }

    @ViewBuilder
    private func widget(_ store: SpeakerStore) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HeaderView(store: store, showSettings: $showSettings)
            if showSettings {
                VStack(alignment: .leading, spacing: 12) {
                    SettingsView(model: model)
                    Divider()
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
            if store.isStandby {
                HStack {
                    Image(systemName: "moon.zzz")
                    Text("Speaker is in standby").foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
                .transition(.opacity)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    NowPlayingView(store: store)
                    TransportView(store: store)
                }
                .transition(.opacity)
            }
            Divider()
            VolumeView(store: store)
                .disabled(store.isStandby || !store.isReady)
            if let error = store.lastError {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }
}
