import AppKit
import SwiftUI
import Observation
import KefKit

/// The on-screen readout for the volume hotkeys. macOS shows its own only for its own output
/// level, and the hotkeys bypass that, so the app draws this one.
///
/// It follows the system's volume panel: a rounded translucent card under the menu bar at the
/// top right, naming the device, with the level between a quiet and a loud speaker glyph. It
/// is a non-activating panel and must never take focus, because every press would otherwise
/// pull the user out of the app in front.
@MainActor
final class VolumeHUD {
    private let state = HUDState()
    private var panel: NSPanel?
    private var hideTask: Task<Void, Never>?

    private let width: CGFloat = 260
    private let visibleFor = Duration.milliseconds(1200)
    private let fadeOut = 0.25

    /// Height grows for the row of limit marks, so the card stays tight without them.
    private var height: CGFloat { state.limits.isActive ? 68 : 60 }

    func show(volume: Int, isMuted: Bool, maxVolume: Int, limits: VolumeLimits, deviceName: String) {
        state.volume = volume
        state.isMuted = isMuted
        state.maxVolume = max(maxVolume, 1)
        state.limits = limits
        state.deviceName = deviceName

        let panel = panel ?? makePanel()
        self.panel = panel
        panel.setContentSize(NSSize(width: width, height: height))
        position(panel)
        // A zero-length animation replaces a fade that is still running. Writing
        // `alphaValue` directly would not: the running animation keeps its own frames
        // coming and the panel would carry on fading out under a fresh press.
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0
            panel.animator().alphaValue = 1
        }
        panel.orderFrontRegardless()

        hideTask?.cancel()
        hideTask = Task { [weak self] in
            try? await Task.sleep(for: self?.visibleFor ?? .milliseconds(1200))
            guard !Task.isCancelled, let self, let panel = self.panel else { return }
            NSAnimationContext.runAnimationGroup { context in
                context.duration = self.fadeOut
                panel.animator().alphaValue = 0
            } completionHandler: {
                MainActor.assumeIsolated {
                    // A newer press may have restored the panel while it faded.
                    if panel.alphaValue == 0 { panel.orderOut(nil) }
                }
            }
        }
    }

    private func makePanel() -> NSPanel {
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: width, height: height),
                            styleMask: [.borderless, .nonactivatingPanel],
                            backing: .buffered,
                            defer: false)
        panel.isFloatingPanel = true
        panel.level = .statusBar
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .stationary]
        panel.contentView = NSHostingView(rootView: VolumeHUDView(state: state))
        return panel
    }

    /// Top right of the screen holding the pointer, just under the menu bar, where the
    /// system's own volume panel appears. `visibleFrame` already excludes the menu bar and
    /// any notch, so its top edge is the right anchor.
    private func position(_ panel: NSPanel) {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
        guard let frame = screen?.visibleFrame else { return }
        let size = panel.frame.size
        panel.setFrameOrigin(NSPoint(x: frame.maxX - size.width - 12,
                                     y: frame.maxY - size.height - 8))
    }
}

@MainActor
@Observable
final class HUDState {
    var volume = 0
    var maxVolume = 100
    var isMuted = false
    var limits = VolumeLimits.none
    var deviceName = ""
}

private struct VolumeHUDView: View {
    @Bindable var state: HUDState

    private var fraction: Double {
        state.isMuted ? 0 : Double(state.volume) / Double(max(state.maxVolume, 1))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 8) {
                Text(state.deviceName.isEmpty ? "Speaker" : state.deviceName)
                    .font(.system(size: 12, weight: .medium))
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 4)
                Text(state.isMuted ? "muted" : "\(state.volume)")
                    .font(.system(size: 12).monospacedDigit())
                    .foregroundStyle(.secondary)
            }
            HStack(spacing: 8) {
                glyph(state.isMuted ? "speaker.slash.fill" : "speaker.fill")
                VStack(spacing: 0) {
                    level
                    if state.limits.isActive {
                        VolumeRangeMarks(range: state.limits.range(hardMax: state.maxVolume),
                                         hardMax: state.maxVolume,
                                         trackInset: 0)
                            .frame(height: 6)
                            .padding(.top, 2)
                    }
                }
                glyph("speaker.wave.3.fill")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var level: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(.quaternary)
                Capsule().fill(.primary).frame(width: max(geo.size.width * fraction, 0))
            }
        }
        .frame(height: 6)
    }

    private func glyph(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)
            .frame(width: 16)
    }
}
