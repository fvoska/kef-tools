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
Step by step, it runs `bundle.sh`, `pkill`s the running copy, clears the
app's Accessibility permission, `ditto`s the bundle over the target and
`open`s it.

The bundle is ad-hoc signed, so every build has a new code directory hash
and macOS treats it as a different app: the Accessibility grant given to
the last build no longer applies to the new one. The record left behind
keeps the app in the System Settings list while `AXIsProcessTrusted()`
says no, and can stop the new copy from asking again — so the install
clears it with `tccutil reset Accessibility tech.voska.kefnow`, and the
volume keys ask for permission again on the next tick of the box. Signing
with a stable self-signed certificate instead would end this; nothing
does that today.

Built locally, so there is no Gatekeeper prompt; macOS only asks for local
network access on first launch. "Start KEF Now at login" in Settings
registers the app as a login item (`SMAppService`); it points at the
bundle's current path, so toggle it again after moving the app. Settings
live in `UserDefaults` (`tech.voska.kefnow`) and survive replacing the
bundle. Run only one copy at a time: two bundles share the identifier and
would show two menu bar icons.

First launch shows a setup screen that searches the network for KEF speakers and also accepts a manual IP address.
Change the speaker later via the gear in the widget. The address is stored
in `UserDefaults` under `kefHost`; `defaults delete tech.voska.kefnow
kefHost` brings the setup screen back.

## Roon (optional)

Settings sections (Speaker, General, Volume, Roon) collapse and expand from their
headers; the state is remembered (`settingsSection.*` keys). Roon starts collapsed.

Settings → Roon has a **Zone** dropdown. Pick the Roon zone that plays to the
speaker and the widget takes title, artist, album, cover art, progress and the
play/pause, previous and next buttons from that zone instead of the speaker.
With Roon as the source the progress bar is a scrubber: drag or click it to
seek (`transport:2/seek`, absolute seconds). The speaker API has no seek, so
the bar is read-only on the KEF path.
Volume, mute, power and the input buttons always stay on the KEF API. Design:
`../../docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`.

First use: open Settings. KEF Now finds the Core (SOOD multicast, or the
optional **Core address** field as `host[:port]`, default port 9330) and asks
to register; Roon shows "KEF Now" under **Settings → Extensions**. Click
**Enable** there once. The pairing token is stored per Core, so later launches
connect silently. The Roon connection runs while a zone is selected or while
the Roon section is expanded; with "Off" selected it stops when the section
collapses or Settings closes, so discovery only runs on demand.

Fallback rules (`PlaybackResolver` in `Sources/RoonKit`): the speaker's own
data is shown when no zone is selected, the Core is unreachable, the zone is
missing (grouped, Core restarted), the speaker is on a physical input, or the
Roon zone is paused/stopped while the speaker reports something else playing
(Spotify Connect, another AirPlay sender). Otherwise Roon wins, including a
paused Roon zone, which is what lets you resume an AirPlay stream that the
speaker itself cannot resume.

Verified against Roon Core 2.71 (build 1683) on 2026-09-15: discovery,
registration, zone subscription, transport controls and the cover art URL
(`http://<core>:9330/api/image/<key>?scale=fit&width=300&height=300`). Roon
pings a registered extension every few seconds; KEF Now closes and reconnects
after 45 s of silence, except while a first-run registration is waiting for
Enable (no pings arrive before that). Observed once, unexplained: the first
SOOD query from a freshly built test binary got no reply; every later run
answered. A live test runs with `ROON_LIVE=1 swift test --filter LiveRoonTests`.

Settings keys: `roonZoneID`, `roonCoreAddress`, `roonTokens` (core id →
token). Reset clears them.

## Layout

- `Sources/KefKit` — API client, models, event loop, `SpeakerStore` (no UI)
- `Sources/RoonKit` — Roon extension client: SOOD discovery, MOO framing over a
  WebSocket, `RoonSession` (register → subscribe zones, reconnect), `RoonStore`,
  `PlaybackResolver` (which source the widget shows)
- `Sources/KefNow` — SwiftUI views in an `NSPopover` hung from an `NSStatusItem` (`StatusItemController`).
  The entry point is `main.swift` (AppKit lifecycle), not a SwiftUI `App`: an `App` needs at
  least one scene, and macOS opened that scene at launch, which showed a blank "KEF Now
  Settings" window on every start (observed 2026-09-16). The app's own settings live in the
  popover, so no scene is wanted.

  `main.swift` sets `NSApplication.shared.delegate` itself. `@main` on the delegate class
  does not work here: it runs `NSApplicationMain`, which takes the delegate from the main
  nib, and this bundle has none — so `NSApp.delegate` stayed nil,
  `applicationDidFinishLaunching` never ran and the app started with no status item at all
  (observed 2026-09-16). `NSApplication.delegate` is weak, so the delegate is held by a
  global.
- `Tests/KefKitTests` — unit tests with fixtures captured from the speaker
- `Tests/RoonKitTests` — protocol and session tests against a scripted Core, with a
  zone list captured from the real Core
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
- **Time counter.** Click the elapsed time under the progress bar to switch
  it to time remaining (shown as `-m:ss`, counting down to 0) and back. The
  total on the right never changes. Remembered under `progressCountdown`.
- **Menu bar cover art toggle.** A setting lets you disable cover art in
  the menu bar icon, for anyone who prefers a plain icon there.
- **Reset button.** Clears the stored speaker address (`kefHost`) and
  brings back the first-launch setup screen — the same effect as
  `defaults delete tech.voska.kefnow kefHost`.
