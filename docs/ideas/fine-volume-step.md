# Idea: fine volume step with a modifier (macOS + Windows)

Status: **idea, not started**. Written 2026-09-17 (owner request). Applies to
both apps once the Windows app exists; nothing below has been built.

## What macOS does natively

When the volume keys change the Mac's own output level, holding **⌥⇧
(Option + Shift)** while pressing volume up or down moves the level in
quarter steps instead of full steps. KEF Now's "Volume keys on the
keyboard" setting swallows those key events (`MediaKeyTap`) and writes
`player:volume` instead, so the native fine step is lost while the setting
is on.

## The improvement

While the app hijacks the volume keys, a modifier held together with the
key forces the step to **1**, regardless of the **Step** value in Settings
→ Volume (1–10, default 2). Only the hijack path changes; the widget
slider and the chord are unaffected unless the optional part below is
taken.

| Platform | Fine-step modifier | Why this one |
|---|---|---|
| macOS | **⌥⇧ + volume key** | The same chord macOS uses natively, so muscle memory carries over. The system-defined event the tap receives carries `modifierFlags`, so the tap can read Option and Shift from the same `NSEvent` it already decodes (**to verify**: flags are present on the `systemDefined` event, not only on key events). |
| Windows | **Ctrl + volume key** (proposed) | Windows has no native fine-step chord to copy. Ctrl is free: neither Windows nor the common OEM utilities bind Ctrl+Volume. The low-level hook sees the Ctrl key's own down/up events, so `MediaKeyHook` keeps an "is Ctrl down" bit the same way it keeps the per-key is-down bit for mute, and never needs `GetAsyncKeyState` on the hook path (**to verify** that no vendor keyboard software claims Ctrl+Volume on the target machine). Shift+Volume is the fallback if Ctrl clashes. |

Behaviour details, both platforms:

- Modifier held → step 1, still clamped by the optional volume limits and
  still moving only towards the allowed range (`VolumeStep.next` with
  `step: 1`).
- Key repeat with the modifier held repeats at step 1, so holding the keys
  sweeps slowly; that is the point.
- The HUD shows the value as usual; no extra indicator needed.
- Mute is not affected by the modifier.
- No setting: the modifier is always active while the volume-keys switch
  is on. Mention it in the Settings caption under the switch and in both
  READMEs.

Optional, same idea for the chord: **⌃⌥⇧↑/↓** on macOS and
**Ctrl+Alt+Shift+Up/Down** on Windows as the fine variant of the fixed
chord. This means registering two more hot keys per platform; decide when
the base feature is in.

## Where it lands

- macOS: `MediaKeyTap.handle` reads the modifier flags and passes a
  `fine: Bool` in `MediaKeyPress`; `AppModel.handleHotkey` uses `1` instead
  of `volumeStep` when it is set. `MediaKeyDecoder` gains a flags
  parameter and a test.
- Windows: `MediaKeyHook` tracks the Ctrl state and sets the same flag on
  the posted message; `AppModel` does the same as on macOS. The
  `MediaKeyPress` type in `KefKit.NET` gains the `Fine` field.
- Docs: `apps/macos/README.md` "Volume hotkeys", `apps/windows/README.md`,
  and the Windows design spec §8.2.
