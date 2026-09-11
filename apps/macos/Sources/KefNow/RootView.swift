import SwiftUI
import KefKit

struct RootView: View {
    @Bindable var model: AppModel
    @State private var showSettings = false
    @State private var hoverHint: String?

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
        .onChange(of: model.host) { _, newValue in
            if newValue == nil { showSettings = false }
        }
    }


    @ViewBuilder
    private func widget(_ store: SpeakerStore) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HeaderView(store: store, showSettings: $showSettings, hoverHint: $hoverHint)
            if showSettings {
                // Settings replaces the player instead of pushing it down: the popover
                // window resizes without animation, so fewer height changes look calmer.
                SettingsView(model: model)
            } else {
                if store.isStandby {
                    HStack {
                        Image(systemName: "moon.zzz")
                        Text("Speaker is in standby").foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 16)
                } else {
                    NowPlayingView(store: store)
                    if !store.nowPlaying.isPhysicalInput {
                        TransportView(store: store, hoverHint: $hoverHint)
                    }
                }
                Divider()
                VolumeView(store: store, hoverHint: $hoverHint)
                    .disabled(store.isStandby || !store.isReady)
                if let error = store.lastError {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }
}
