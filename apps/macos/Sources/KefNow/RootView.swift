import SwiftUI
import KefKit

struct RootView: View {
    @Bindable var model: AppModel
    /// Reports the rendered size so the popover can match it exactly.
    var onSizeChange: (CGSize) -> Void = { _ in }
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
        // Ideal height regardless of what the popover proposes, measured after layout,
        // and pinned to the top: a popover that is briefly the wrong height then clips
        // at the bottom instead of shifting the header.
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { onSizeChange($0) }
        .frame(maxHeight: .infinity, alignment: .top)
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
                    NowPlayingView(store: store, model: model)
                    if !store.nowPlaying.isPhysicalInput {
                        TransportView(model: model, hoverHint: $hoverHint)
                    }
                }
                Divider()
                VolumeView(store: store, limits: model.volumeLimits, hoverHint: $hoverHint)
                    .disabled(store.isStandby || !store.isReady)
                // Also shown in standby: selecting an input wakes the speaker into it.
                SourcesView(store: store, hoverHint: $hoverHint)
                    .disabled(store.connection != .connected)
                if let error = store.lastError ?? model.roon.lastError {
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
