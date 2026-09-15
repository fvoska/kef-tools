# KEF Now (macOS menu bar app)

Shows what the KEF LSX II LT is playing and controls transport, volume,
mute and the input source through the speaker's local HTTP API. Design:
`../../docs/superpowers/specs/2026-09-11-kef-now-menubar-design.md`.

## Build and run

```bash
swift test                 # KefKit unit tests
./scripts/bundle.sh        # → build/KEF Now.app
open "build/KEF Now.app"
```

## Install for daily use

```bash
./scripts/local-setup.sh   # build, quit the running copy, install to /Applications, launch
make install               # the same, from the repo root (also: make build, make test)
```

It takes an optional target path (default `/Applications/KEF Now.app`).
Step by step, it runs `bundle.sh`, `pkill`s the running copy, `ditto`s the
bundle over the target and `open`s it.

Built locally, so there is no Gatekeeper prompt; macOS only asks for local
network access on first launch. "Start KEF Now at login" in Settings
registers the app as a login item (`SMAppService`); it points at the
bundle's current path, so toggle it again after moving the app. Settings
live in `UserDefaults` (`com.fvoska.kefnow`) and survive replacing the
bundle. Run only one copy at a time: two bundles share the identifier and
would show two menu bar icons.

First launch shows a setup screen that searches the network for KEF speakers and also accepts a manual IP address.
Change the speaker later via the gear in the widget. The address is stored
in `UserDefaults` under `kefHost`; `defaults delete com.fvoska.kefnow
kefHost` brings the setup screen back.

## Layout

- `Sources/KefKit` — API client, models, event loop, `SpeakerStore` (no UI)
- `Sources/KefNow` — SwiftUI views in an `NSPopover` hung from an `NSStatusItem` (`StatusItemController`)
- `Tests/KefKitTests` — unit tests with fixtures captured from the speaker
- `Support/Info.plist`, `scripts/bundle.sh` — app bundle packaging
- `Support/AppIcon.svg` → `Support/AppIcon.icns` via `scripts/make-icon.sh`; the menu bar
  glyph that matches it is drawn in code (`Sources/KefNow/MenuBarGlyph.swift`)

## Behaviour notes

Observed against a real LSX II LT (firmware 2.1.86) — see
`../../docs/api/paths/player-player-control.md` and
`../../docs/api/paths/player-volume.md` for the underlying API behaviour
these follow.

- **AirPlay pause = stop, resume at the source.** The speaker has no
  working pause/resume over AirPlay — only `stop`. Clicking pause on an
  AirPlay stream stops it outright and shows "Paused. Resume from the
  AirPlay source."; playback must be restarted from the AirPlay sender
  (e.g. Roon), not from KEF Now.
- **Unmute over AirPlay only works at the source.** While an AirPlay
  sender holds the speaker muted, KEF Now's unmute write is accepted by
  the speaker but reverts within about a second; the widget disables
  unmute with a hint rather than pretending the write worked.
- **Physical inputs show no transport.** USB, optical, Bluetooth, and
  other physical sources have nothing for the speaker to control, so the
  widget shows an input icon and name instead of play/pause/next/prev.
- **Input buttons.** One button per input: Network, Bluetooth, HDMI,
  Optical and USB, the five values the LSX II LT reports; an input the
  speaker reports outside that list (coaxial or aux on other models) is
  added while it is active. Selecting one writes
  `settings:/kef/play/physicalSource`; the speaker echoes the change at
  once. In standby the buttons stay: selecting an input wakes the speaker
  into it, the status flipping to `powerOn` a few seconds later
  (observed 2026-09-15). After a switch the row is held for two seconds:
  changing inputs in quick succession confuses the speaker.
- **Menu bar cover art toggle.** A setting lets you disable cover art in
  the menu bar icon, for anyone who prefers a plain icon there.
- **Reset button.** Clears the stored speaker address (`kefHost`) and
  brings back the first-launch setup screen — the same effect as
  `defaults delete com.fvoska.kefnow kefHost`.
