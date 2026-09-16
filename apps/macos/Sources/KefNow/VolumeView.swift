import SwiftUI
import KefKit

struct VolumeView: View {
    let store: SpeakerStore
    var limits: VolumeLimits = .none
    @Binding var hoverHint: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            row
            Text(store.muteHint ?? " ")
                .font(.caption)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .opacity(store.muteHint == nil ? 0 : 1)
        }
    }

    private var row: some View {
        HStack(spacing: 10) {
            Button {
                Task { await store.toggleMute() }
            } label: {
                Image(systemName: store.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .frame(width: 18)
            }
            .buttonStyle(.borderless)
            .disabled(store.muteHeldBySource)
            .hoverHint(store.muteHeldBySource ? "Unmute from the AirPlay source" : (store.isMuted ? "Unmute" : "Mute"), into: $hoverHint)

            VStack(spacing: 1) {
                Slider(
                    value: Binding(
                        get: { Double(store.volume) },
                        // The slider keeps the speaker's full range; dragging stops at the
                        // optional limits because the value written back is clamped.
                        set: { store.setVolume(limits.clamp(Int($0.rounded()), hardMax: store.maxVolume)) }
                    ),
                    // No `step`: on macOS it draws one tick mark per step, which at 0...100
                    // renders as a grey line under the track. The setter rounds to an integer.
                    in: 0...Double(max(store.maxVolume, 1))
                )
                if limits.isActive {
                    VolumeRangeMarks(range: limits.range(hardMax: store.maxVolume), hardMax: store.maxVolume)
                        .frame(height: 5)
                        .hoverHint(rangeHint, into: $hoverHint)
                }
            }

            Text("\(store.volume)")
                .font(.body.monospacedDigit())
                .frame(width: 30, alignment: .trailing)
        }
    }

    private var rangeHint: String {
        let range = limits.range(hardMax: store.maxVolume)
        return "Slider limited to \(range.lowerBound)–\(range.upperBound). Change in Settings."
    }
}

/// Two end marks joined by a thin line under the slider track, spanning the allowed range.
/// The macOS slider track is inset by roughly half the knob width on each side; the HUD's
/// own bar has no knob, so it passes `trackInset: 0`.
struct VolumeRangeMarks: View {
    let range: ClosedRange<Int>
    let hardMax: Int
    var trackInset: CGFloat = 10

    var body: some View {
        GeometryReader { geo in
            let usable = max(geo.size.width - 2 * trackInset, 1)
            let x0 = trackInset + usable * CGFloat(range.lowerBound) / CGFloat(max(hardMax, 1))
            let x1 = trackInset + usable * CGFloat(range.upperBound) / CGFloat(max(hardMax, 1))
            ZStack(alignment: .topLeading) {
                Capsule()
                    .fill(Color.accentColor.opacity(0.45))
                    .frame(width: max(x1 - x0, 1), height: 1.5)
                    .offset(x: x0, y: 1.5)
                ForEach([x0, x1], id: \.self) { x in
                    Capsule()
                        .fill(Color.accentColor)
                        .frame(width: 2, height: 5)
                        .offset(x: x - 1)
                }
            }
        }
    }
}
