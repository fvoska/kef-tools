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

## EQ and calibration in a terminal

> Written and tested on Linux, with pretend sound devices. Not run on a Mac yet: start with `kef-now check`.

The app has no EQ window yet. The `kef-now` command does all of it: the EQ, profiles and room calibration. It shares its rules with the
[Omarchy plugin](../omarchy/README.md#command-line), and does not need the app.

```bash
brew install node python
make macos-cli                          # from the repo root; run it again after a git pull that changes what it needs
kef-now config host 192.168.1.22        # the speaker's address, as in the app's Settings
kef-now check                           # reads only: the EQ, the mic, the output
kef-now check --write                   # moves the treble a little and back
```

For sweeps, connect the speaker to the Mac by USB, and the measuring mic. In Audio MIDI Setup set the KEF's output volume to the highest. Pause other sound: unlike on
Linux, it is not noticed. macOS asks once whether the terminal may use the microphone; without that the mic is silent (System Settings → Privacy & Security →
Microphone).

```bash
kef-now mic file ~/Downloads/7154737_90deg.txt
kef-now check --write --sound --cal ~/Downloads/7154737_90deg.txt    # a minute of sweeps
kef-now calibrate                       # Ctrl+C stops it and puts your EQ back
kef-now profile; kef-now room; kef-now effects
kef-now sweeps export ~/Desktop/room.json   # to look at it in the EQ window on Omarchy: Import, or kef-now sweeps import
```

- One command at a time: a second terminal is told to wait.
- `progress`, `calibrate now`, `--no-wait`, `eq undo`, `find` and the windows need the Omarchy shell.
- Settings and profiles are in `~/.config/kef-now`, apart from the app's. To bring profiles from another computer, copy `eq-profiles.json` there.

## Roon (optional)

Settings sections (Speaker, General, Volume, Roon, Music Assistant, Log) collapse
and expand from their headers; the state is remembered (`settingsSection.*` keys).
Roon, Music Assistant and Log start collapsed.

Settings → Roon has a **Zone** dropdown. Pick the Roon zone that plays to the
speaker and the widget takes title, artist, album, cover art, progress and the
play/pause, previous and next buttons from that zone instead of the speaker.
With Roon as the source the progress bar is a scrubber: drag or click it to
seek (`transport:2/seek`, absolute seconds). The speaker API has no seek, so
the bar is read-only on the KEF path, except on a Music Assistant stream (see
below).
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
(Spotify Connect, another AirPlay sender). While Roon plays, Roon wins. When
neither plays, the one that played last wins (`lastActive`), so a pause keeps
the widget, and the next play, on the player that was paused: a paused Roon
zone resumes in Roon, and a stream paused in Music Assistant resumes in Music
Assistant, not in an idle Roon zone. Just after launch, before anything has
played, a paused Roon zone wins, as before.

The speaker forgets an AirPlay track as soon as its stream stops. So when a
Music Assistant stream stops, KEF Now asks Music Assistant once; if its queue
is paused (Music Assistant reports that as `idle` with the item kept,
`docs/api/senders.md` M1), the widget keeps the last track, shown as paused,
and play resumes it there. The held track goes when the speaker starts to play
again (after a resume from KEF Now: when the speaker has real metadata), or
when a press finds Music Assistant no longer paused.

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

## Music Assistant (optional): AirPlay pause

Over AirPlay the speaker can only `stop`: it drops the stream, and the sender
(Music Assistant, Roon) never hears of it, so it keeps showing "playing". With
Music Assistant set up (Settings → Music Assistant), play/pause, next and
previous on an AirPlay stream go to Music Assistant instead, which really
pauses, resumes and skips. This is the same feature as in the Omarchy plugin
(`../omarchy`); `Sources/MassKit/MassRules.swift` is a port of its `Model.js`
rules, so keep the two in step.

- Order: the Roon zone while Roon is the source (see above), then Music
  Assistant, then the speaker's own `stop`.
- Player: by default, Music Assistant's player at the speaker's IP address.
  The **Player** dropdown can pick another one. If that player isn't playing or
  paused, or Music Assistant can't be reached, the press falls back to the
  speaker.
- KEF Now asks Music Assistant only when a transport button is pressed, when
  a setting changes, when the section opens, when the speaker's title changes
  on an AirPlay stream, and 2.5 s after a seek: no polling. While it is set up,
  all three buttons are on for an AirPlay stream.
- On Music Assistant's stream the card takes from MA's player
  (`current_media`): the cover when the speaker has none, the track when the
  speaker has only a placeholder ("cliairplay"), the length and the position.
  The position runs on a local clock from MA's `elapsed_time`; the speaker's
  play time restarts with every stream. The source line reads "Music Assistant
  · AirPlay", and the bar seeks (`players/cmd/seek`) while MA plays.
- Address: **Find** browses `_mass._tcp` (TXT `base_url`, else the service's
  IPv4 address and port), or type `http(s)://host[:port]`.
- Token: in Music Assistant, profile → Security → Long-lived access tokens →
  Create new token. It is kept in the login keychain (generic password,
  service `tech.voska.kefnow`, account `music-assistant-token`), never in
  `UserDefaults`. A Home Assistant token pasted by mistake is recognised and
  explained. The bundle is signed ad hoc, so after each install macOS asks once
  whether KEF Now may read the item; "Always Allow" holds until the next build.
  The keychain is only read on a Mac where a Music Assistant address is saved.

Settings keys: `musicAssistantURL`, `musicAssistantPlayer`. Reset clears them
and deletes the keychain item.

## Log

KEF Now keeps a log in `~/Library/Logs/KEF Now/kef-now.log`, the same log as
the Omarchy plugin's, line for line in format (`ActivityLog` in
`Sources/KefKit`). It records:

- Each write to the speaker with the speaker's answer. Volume writes are left
  out because a drag sends many per second, but their failures are logged.
- Connection changes, and input, status, mute and track changes.
- Where each transport press went: Roon, Music Assistant or the speaker, and why.
- Roon and Music Assistant status, settings changes and errors.

It keeps the newest 2000 lines across restarts and writes the file a second
after the last line. Every line also goes to the unified log (subsystem
`tech.voska.kefnow`, category `activity`). Tokens are never logged.

Settings → Log opens the file in the default app for `.log` files (Console),
copies the whole log to the clipboard, or shows it in Finder.

## Volume hotkeys (optional)

The macOS output slider and the volume keys change the Mac's own output level
— over USB that is the speaker's input gain stage, not the master volume the
remote and KEF Connect change. These hotkeys write `player:volume` instead, so
they move the same master volume whatever input the speaker is on.

Settings → Volume has two independent switches, both off by default. Either,
both or neither can run:

- **Shortcut ⌃⌥↑ / ⌃⌥↓** — a Carbon hot key (`RegisterEventHotKey`), which
  needs no permission. The combination is fixed. Carbon reports no
  auto-repeat, so holding a key is driven by `KeyRepeater` at the user's own
  key-repeat delay and interval. There is no chord for mute; use the volume
  keys or the mute button in the widget.
- **Volume keys on the keyboard** — a `CGEventTap` that reads the volume up,
  volume down and mute keys and swallows them, so the Mac's output level stays
  where it is. This needs Accessibility permission (System Settings → Privacy
  & Security → Accessibility). Switching it on opens the prompt. Because the
  app is signed ad hoc, macOS sees each build as a new binary, so permission
  must be granted again after `make install` — which clears the old record
  for you, so the prompt comes back (see "Install for daily use").

  The permission is watched, not read once: while the setting is on, a
  two-second timer starts the tap as soon as permission appears and stops it as
  soon as permission goes, before a key can be pressed. macOS also disables a
  tap by itself now and then, and the usual answer is to switch it on again —
  but never blindly. `MediaKeyTap` checks the permission first and counts the
  attempts (`ReEnableBudget`, five in ten seconds); past that it gives up and
  says so in Settings, instead of trading disable/enable with the window server
  on the path every key event takes. **Unverified:** a build without those
  guards froze the Mac's input when the permission was taken away from a
  running app and a volume key was then pressed (reported 2026-09-16). The
  re-enable loop is the likely cause, but this was not reproduced on purpose.

  Another app with an active event tap in front of this one (BetterDisplay, for
  example) can take the keys first, and KEF Now then never sees the press. The
  same timer reads the system's tap list, and Settings names the apps that are
  probably in front (`VolumeKeyConflict`). It is a warning, not proof: macOS
  does not say whether an app really takes a key, and "in front" is read from
  the list's order — newest first, observed 2026-12-23, not documented.
  Switching the setting off and on makes KEF Now's tap the newest again, but
  only until the other app makes a new one.

  With BetterDisplay, the lasting fix is to turn off its volume control
  (confirmed 2026-12-23: the keys worked at once). The warning can stay after
  that if BetterDisplay keeps its tap for other keys, because the tap list does
  not say which keys an app uses.

A press is swallowed only when KEF Now uses it. With no speaker configured,
while the connection is down, or while the speaker is in standby
(`SpeakerStore.acceptsVolumeWrites`), the keys fall through to macOS, so the
Mac is never left without volume control and a sleeping speaker does not
swallow the keys for whatever else is playing. Mute is left alone while an
AirPlay sender holds the speaker muted, for the same reason as the widget's
mute button.

**Step** (1–10, default 2) is how far one press moves the volume. Key repeat
runs at the rate set in System Settings — as fast as one press every 15 ms —
so a small step is enough. Holding a key does not flood the speaker:
`SpeakerStore.setVolume` already coalesces writes to one every 100 ms and
sends the newest value.

Every press is clamped by the optional slider limits above it. The speaker can
already sit outside those limits, because the remote does not know about them;
a press then moves towards the allowed range and never the other way
(`VolumeStep` in `Sources/KefKit`).

Since the OS volume is bypassed, macOS shows no readout of its own, so KEF Now
draws one: a non-activating `NSPanel` (`VolumeHUD`), for 1.2 s. It follows the
system's volume panel — a rounded translucent card under the menu bar at the
top right of the screen holding the pointer, naming the speaker, with the level
between a quiet and a loud speaker glyph, and the value on the right.
`visibleFrame` gives the anchor, so a notch and the menu bar are already
accounted for. It never takes focus — otherwise every press would pull the user
out of the app in front.

With volume limits set, the card grows a row of the same `VolumeRangeMarks` the
slider draws — two end ticks joined by a thin line, no numbers. The bar keeps
the speaker's full 0…max range, so the marks show where the presses stop.

Settings keys: `volumeChord`, `volumeKeys`, `volumeStep`.

## Layout

- `Sources/KefKit` — API client, models, event loop, `SpeakerStore`, `ActivityLog` (no UI)
- `Sources/RoonKit` — Roon extension client: SOOD discovery, MOO framing over a
  WebSocket, `RoonSession` (register → subscribe zones, reconnect), `RoonStore`,
  `PlaybackResolver` (which source the widget shows)
- `Sources/MassKit` — Music Assistant: the rules (`MassRules`), the `/api`
  client, `MassStore`, `_mass._tcp` discovery and the keychain token store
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
- `Tests/MassKitTests` — the Omarchy plugin's Music Assistant tests, ported, and
  `MassStore` against a fake API and secret store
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
  (e.g. Roon), not from KEF Now — unless Roon or Music Assistant is set up,
  which pause and resume at the sender.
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
