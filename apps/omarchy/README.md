# KEF Now for Omarchy

The KEF Now macOS menu bar app (`../macos`) as an Omarchy shell plugin: a
speaker icon in the bar that opens a floating card showing what the KEF LSX II
LT is playing. From the card you control transport, volume and mute, power, and
the input. It talks to the speaker's local HTTP API, like the macOS app.

## Install

```bash
make omarchy-install       # from the repo root
```

`scripts/install.sh` links `fvoska.kef-now/` into
`~/.config/omarchy/plugins/`, links `bin/kef-now` into `~/.local/bin`, and
enables the plugin. That one step adds the bar widget (right section) and
starts the service. It also offers to hand the volume keys to the speaker (see
[Volume hotkeys](#volume-hotkeys)). `make omarchy-uninstall` undoes all of it,
except your settings. The plugin is linked, but the shell caches its compiled
QML, and neither re-enabling the plugin nor `omarchy-shell shell
reloadPlugins` reliably replaces it. After you change any `.qml` or `Model.js`,
run `omarchy restart shell`.

The shell loads the committed bundle `fvoska.kef-now/build/kef-core.js`, so
the install needs no Node. `npm ci` (in `apps/omarchy`) is only for
development: after you change anything in `core/`, `Model.js` or `tools/`,
run `make omarchy-bundle` (it runs `npm ci` and `tools/bundle.mjs`), commit the
new `build/kef-core.js`, and run `omarchy restart shell`.

With no speaker set, a click on the bar icon opens Settings. Settings has
its own window (`KEF Now – Settings`, 460×640, one window for all monitors).
It floats in the middle of the screen, and Hyprland's float toggle (Super+T)
tiles it. Open it with the cog in the card, S in the card, or
`omarchy-shell fvoska.kef-now settings`; Esc closes it. It searches the network for KEF speakers
(`avahi-browse -tpr _airplay._tcp`, keeping entries whose TXT record says
`manufacturer=KEF`, as the macOS app's Bonjour search does). You can also
enter the address by hand. Settings are kept in
`~/.config/kef-now/settings.json` (`$XDG_CONFIG_HOME/kef-now`). The service
watches the file, so hand edits apply straight away:

```json
{ "host": "192.168.1.22", "volumeStep": 2, "limitMin": -1, "limitMax": -1, "cliamp": true, "barCover": true }
```

`barCover` (Settings → "Cover art in the bar", on by default) swaps the bar
icon for the playing track's cover, as the macOS menu bar does. The speaker
mark stays until the cover has loaded, and comes back when playback stops.

The Settings window is grouped into sections that open and close: Speaker and
General (open by default), then Roon, Music Assistant and Log. Speaker can't
be closed while no speaker is set.

### Cover

The card and the bar show one cover file. When the track's cover URL changes,
the service fetches it once into `$XDG_CACHE_HOME/kef-now/covers/` (default
`~/.cache/kef-now/covers/`), and the bar and the card both show that file. A
file that is already there is used again. After a download, the newest 20 files
stay. A `file://` cover is shown as it is. If a fetch fails, it is tried again
after 1, 2 and 4 s. If the track changes while the old cover loads or retries,
the old file is never shown for the new track.

`limitMin` / `limitMax` (-1 = off) are the optional volume limits, set in
Settings → General → Volume limits (Lowest, Highest), as in the macOS app. The
slider, the wheel and the hotkeys stop at them; the lowest stays under the
highest. The volume bar marks each limit with a notch and dims the track beyond
it (`LimitSlider.qml`: the shell's `PanelSlider` with that layer added; keep the
two in step). A limit switched off comes back at its last value while the Settings window is open.

## EQ and room calibration

> Built without the speaker or a mic at hand. Go through
> [`docs/eq-test-guide.md`](../../docs/eq-test-guide.md) first.

The EQ window (E in the card, its button, or `omarchy-shell fvoska.kef-now eq`) has
the speaker's EQ controls, calibration and profiles, and a chart of the room.

- **Controls:** desk and wall mode, treble, bass extension, phase correction, balance and the
  subwoofer: how many, KEF's presets for its own subs, crossover, level and polarity. Each says what it is for and, once
  measured, what it does in your room. Changes apply at once. Changes made in KEF Connect show within 3 s.
  "Undo changes" goes back to the EQ from when the window opened.
- **Calibrate:** one button, then leave the room, or watch the curve grow as the mic hears each sweep. It wakes the
  speaker if needed, finds a good level with quiet sweeps, counts down, sweeps both speakers
  with each KEF setting, picks the combination nearest the target, checks it with another sweep, keeps what *measured* best (which can
  be the EQ you had), saves it as a profile and sends a notification. About 5 minutes.
  A noisy sweep is done again. Stop, an error or a closed window puts your EQ back.
- **Subwoofer:** any brand. With "Calibrate the subwoofer too" it also finds the crossover, the
  sub's level and its polarity (2 minutes more). On the sub itself: low-pass at the highest frequency or off, polarity
  normal, volume in the middle.
- **Measure once:** sweeps the EQ as it is and changes nothing. After it, moving a control already shows a rough
  prediction.
- **The room** (chart): before, predicted and measured against the target. The prediction follows the controls.
- **Each setting:** what every setting typically does, and what it does here.
- **All sweeps:** every EQ that was swept, the closest to the target first. Click one to see it.
  Delete a single sweep, for example one with a noise in it, or all of them with their recordings. Export the measurement to a file and import it
  on another computer; the one that an import replaces is kept as `calibration.before-import.json` next to `calibration.json`.
- **Profiles:** `~/.config/kef-now/eq-profiles.json`.

It needs a measuring mic with its calibration file (made for the UMIK-1), the PC connected to
the speaker, and `python-numpy`. The EQ controls and profiles work without those. The last
measurement is in `~/.local/state/kef-now/calibration.json`.

Sweeps are played, recorded and analysed by `bin/kef-now-measure`, which also works in a
terminal (`kef-now-measure --help`). Everything about the speaker and the mic that is only assumed so far is in
[`assumptions.json`](fvoska.kef-now/assumptions.json); `~/.config/kef-now/assumptions.json` overrides it
without a restart. How it works: [`docs/room-tuning.md`](../../docs/room-tuning.md).

### Quiet PC fans

KEF Now can stop or slow down the PC's fans while it measures. It works with motherboards whose fan
chip the `nct6775` driver knows, and needs a small helper that runs as root:

```bash
make omarchy-fans-install     # asks for your password; make omarchy-fans-uninstall removes it
```

Then turn on "Quiet fans during calibration" in the EQ window's Calibrate tab, and choose per fan: Do not change, Minimum (a power in percent) or Off. Everything is off until you do.
A water cooler's pump can be on one of the connectors: leave it at Do not change.

The fans come back when the calibration ends, stops or fails, when the shell dies, at a CPU temperature of 80 °C, and after
30 minutes. The helper then compares their speeds with those from before.

> **Automatic fan control may not always come back correctly after a calibration. To be sure, shut down the computer and turn it on again.**

On the one PC this was measured on, quiet fans made little difference at the mic: about 3 dB around 125 to 250 Hz.

## Command line

Everything the EQ window does, `kef-now` does too, with the window closed as well. Both go through the same rules in the
plugin, so they always agree. `kef-now help` lists it all:

```bash
kef-now eq                               # every setting, and what it does in your room
kef-now eq treble -1.5 desk -4           # change; "desk off", "bass extra", "sub 3" …
kef-now eq-all                           # the same EQ on all inputs: on, off, or "now"
kef-now calibrate                        # runs, shows how far it is, ends with the result; Ctrl+C stops it
kef-now room; kef-now sweeps; kef-now effects
kef-now curves > room.tsv                # for a spreadsheet
kef-now profile save "Late evening"; kef-now profile apply "Late evening"
kef-now mic file ~/Downloads/7154737_90deg.txt
kef-now target harman; kef-now output; kef-now calibrate-sub on
kef-now calibrate-volume auto            # or a number: the speaker's volume while it measures
kef-now check --write --sound            # test the assumptions on the real speaker and mic
kef-now find; kef-now config host 192.168.1.22; kef-now volume 30; kef-now input usb
```

Closing the EQ window stops a calibration, also one that was started here.

`--json` gives the answer for scripts, and the exit code says whether it worked. Only the Music Assistant token has no command: it
would show in the process list. Set it in Settings.

The program needs the running plugin (it asks it over the shell's IPC, `omarchy-shell kef-now cli '["eq"]'`).
`kef-now check` and `kef-now-measure` work without it.

### Without the shell, on a Mac

`make macos-cli` (needs Node and Python: `brew install node python`) puts the same command on a Mac. There each command runs the plugin's core by itself
(`host/kef-now-host.js`), and sweeps go through PortAudio. See [`apps/macos/README.md`](../macos/README.md#eq-and-calibration-in-a-terminal).

## cliamp

[cliamp](https://github.com/bjarneo/cliamp), the terminal music player, plays
on the PC. When its audio reaches the speaker over USB (or optical, HDMI…), the
speaker only knows "USB input". So while cliamp plays or is paused and the
speaker is on a wired input, the card shows cliamp's track instead: title,
artist, album, cover, and its station for internet radio. The transport
buttons, `kef-now play-pause | next | previous`, and a click on the progress
bar (seek) then drive cliamp.

- The plugin reads cliamp over MPRIS (`org.mpris.MediaPlayer2.cliamp`) through
  Quickshell's MPRIS service, so changes arrive as they happen, with no polling.
  The station name isn't in MPRIS, so `cliamp status --json` is read once per
  track.
- If the speaker plays a network source (AirPlay, Cast, Spotify Connect), that
  source's own track is shown, even while cliamp plays elsewhere. Standby
  shows the speaker.
- A paused cliamp stays in the card, so it can be resumed from there. A
  stopped or closed cliamp hands the card back to the speaker.
- If more than one cliamp runs, a playing one wins, then a paused one.
- Settings → "Show cliamp's track" turns it off (`"cliamp": false` in
  `settings.json`).
- Internet radio has no length, so there's no progress bar for it. Tracks with
  a length can be seeked by clicking the bar, or with `omarchy-shell kef-now seek <seconds>`.

`tests/fake-cliamp-mpris.py` stands in for cliamp on the session bus without
playing anything. Pass `--name org.mpris.MediaPlayer2.cliamp.fake` when a real
cliamp is running.

## Using it

| Where | What |
|---|---|
| Bar icon: left click | Open or close the card |
| Bar icon: scroll | Speaker volume, one step per notch |
| Bar icon: middle click | Mute |
| Bar icon: right click | Play/pause |
| Card: ←/→ (or ↑/↓) | Volume |
| Card: Space | Play/pause |
| Card: M, N, P | Mute, next, previous |
| Card: S | Open the Settings window (and close the card) |
| Card: E | Open the EQ window (and close the card) |
| Settings and EQ window: Esc | Close (the EQ window not while it calibrates) |
| Card: Esc | Close |
| Card: Tab | Move to the neighbouring bar panel |

The icon is dimmed while the speaker is not connected, and shows a crossed-out
speaker in standby. In the card, the dot on the speaker glyph is the speaker's LED:
the colour of the active input, amber in standby.

## Volume hotkeys

The system volume keys change the PC's output level. Over USB, that's the
speaker's input gain, not the master volume the remote and KEF Connect
change. `kef-now` writes the master volume (`player:volume`) instead. It shows
the level in Omarchy's own OSD, because the system volume doesn't move.

```bash
kef-now up | down | mute     # falls back to the system volume when the speaker can't take it
kef-now play-pause | next | previous | power | status | open
```

If no speaker is set, the connection is down, or the speaker is in standby,
`up`, `down` and `mute` change the system volume instead
(`omarchy-audio-output-volume`), so you always have volume control. This
mirrors the macOS app's fall-through.

The keyboard's own keys do not depend on this fallback: they are bound to
`kef-now` only while the speaker is on (see below).

The media keys (play/pause, next, previous) drive the speaker while it is the
player: a network source (AirPlay, Cast, Spotify Connect) or cliamp feeding
it. Otherwise, such as a desktop player on USB, standby or no speaker, they go
on to Omarchy's media service (`omarchy-shell media playPause | next |
previous`), as they would without the plugin.

### The keyboard's volume keys

`make omarchy-install` asks whether the volume keys should drive the speaker
(`ARGS=--volume-keys` or `ARGS=--no-volume-keys` answers without asking).
On yes, it adds one guarded block to the end of `~/.config/hypr/bindings.lua`,
after backing the file up:

```lua
-- >>> kef-now (managed by kef-tools apps/omarchy/scripts/install.sh)
local kef_now_bindings = os.getenv("HOME") .. "/.config/omarchy/plugins/fvoska.kef-now/hypr/bindings.lua"
if loadfile(kef_now_bindings) then dofile(kef_now_bindings) end
-- <<< kef-now
```

The bindings themselves live in the plugin, in
[`fvoska.kef-now/hypr/bindings.lua`](fvoska.kef-now/hypr/bindings.lua). They
cover the volume and media keys, and are active only while the speaker is
connected and not in standby. The file defines `kef_now_keys(on)`; the plugin
calls it through `hyprctl eval` when the speaker comes on or goes away, and
again after a Hyprland reload. While the speaker is off, the keys have
Omarchy's default bindings and the plugin never sees them. A plugin update changes
the bindings without touching the user's config again, after the next
`hyprctl reload`. If the plugin is removed, the guard loads nothing and
Omarchy's default volume keys come back. Re-running the install keeps the
earlier answer and never adds the block twice. `make omarchy-uninstall` (or
`install.sh --no-volume-keys`) removes the block and checks the config with
`hyprctl configerrors`.

The install also always adds a second guarded block, `-- >>> kef-now windows`
… `-- <<< kef-now windows`, that loads
[`fvoska.kef-now/hypr/windows.lua`](fvoska.kef-now/hypr/windows.lua): the rule
that makes the Settings window (460×640) and the EQ window (1000×700) float, centered. The uninstall
removes it too.

Omarchy has no way for a plugin to declare keybindings. A guarded line in the
user's own bindings file is what's left.

For a chord instead, as in the macOS app's ⌃⌥↑/↓, add your own bindings:

```lua
o.bind("CTRL + ALT + UP", "KEF volume up", "kef-now up", { repeating = true })
o.bind("CTRL + ALT + DOWN", "KEF volume down", "kef-now down", { repeating = true })
```

Holding a key doesn't flood the speaker: volume writes are coalesced to one
every 100 ms, newest value wins.

The underlying IPC is `omarchy-shell kef-now <volumeUp|volumeDown|mute|playPause|next|previous|power|setVolume N|seek S|status|reload>`.
`omarchy-shell fvoska.kef-now <open|close|toggle>` drives the card, and
`omarchy-shell fvoska.kef-now settings` opens the Settings window.

## Music Assistant (AirPlay pause)

Over AirPlay the speaker can only `stop`: it drops the stream, and the sender
(Music Assistant, Roon) never hears of it, so it keeps showing "playing". With
Music Assistant set up (Settings → Music Assistant), play/pause, next and
previous on an AirPlay stream go to Music Assistant instead, which really
pauses, resumes and skips.

- By default the plugin finds Music Assistant's player for the speaker by its
  IP address. Settings → Music Assistant → Player can pick another of Music
  Assistant's players instead (`musicAssistant.player` in `settings.json`).
  If Music Assistant isn't what feeds the speaker (or can't be reached), the
  buttons fall back to the speaker's own `stop`.
- It asks Music Assistant when a button or media key is pressed, when Settings
  shows the status, on each track change, and every 5 s while the speaker
  plays or is paused on such a stream (the shell can't open its websocket).
- State and commands come from the player's active queue
  (`player_queues/get_active_queue`, then `player_queues/play_pause`, `next`,
  `previous`), and from the player only when it has no queue. After a pause,
  Music Assistant reports both the AirPlay player and its queue as `idle`; the
  queue keeps its current item, and `play_pause` on it resumes
  (`docs/api/senders.md`, M1 and M6). The held sender (`nowPlayingSender`), not
  MA's state, decides that a press goes to MA.
- Address: "Find" looks for `_mass._tcp` on the network, or type it
  (`http://host:8095`). Saved in `settings.json` as `musicAssistant.url`.
- Token: in Music Assistant, profile → Security → Long-lived access tokens →
  Create new token. It's kept in the desktop keyring (the Secret Service:
  gnome-keyring on Omarchy) as "KEF Now: Music Assistant token", never in a
  file, so `settings.json` stays safe to share. A token from an older version
  (`~/.config/kef-now/music-assistant.token`) is moved into the keyring and the
  file deleted. If no keyring is reachable, Settings says so; there is no
  plain-text fallback. To look at or delete it by hand:
  `secret-tool lookup service kef-now key music-assistant-token`,
  `secret-tool clear service kef-now key music-assistant-token`.

## Roon

The same AirPlay fix for Roon: with Settings → Roon → "Use Roon" on,
play/pause, next and previous on AirPlay go to the Roon zone that plays to the
speaker, which really pauses, resumes and skips.

### Media keys for another Roon zone

Roon has no MPRIS, so the desktop's media keys don't reach it. `bin/roon-mpris`
publishes one Roon zone, such as this PC's own output, as an MPRIS player. It is
a user service and does not need the Roon app or the speaker.

1. With the plugin installed, link and start the service from this checkout:
   `systemctl --user enable --now "$PWD/apps/omarchy/fvoska.kef-now/systemd/roon-mpris.service"`.
   `systemctl --user disable --now roon-mpris` removes it.
2. Pick the zone in Settings → Roon → Media keys zone. The setting is there only
   while the service is enabled. A change applies at once;
   Off takes Roon away from the media keys.
3. Enable **Roon MPRIS (media keys)** in Roon, Settings → Extensions.

The zone is kept by name (`roon.mediaZone` in `settings.json`), and is also
found while it leads a group. It uses the Roon address from KEF Now's settings,
and needs `python-gobject`. Log: `journalctl --user -u roon-mpris`.

### Which sender: Roon or Music Assistant

With both set up, the card and the buttons follow the sender that feeds the
speaker (`sender` in `kef-now status`):

- While the speaker plays, that's the one that plays too; when both do, the one
  whose title is the speaker's, else the one that fed it before. A sender that
  merely has something paused never takes over: its `next` would start it.
- Paused or stopped, the sender stays as it was. (Music Assistant's AirPlay
  player says "idle" once paused; another sender's paused zone says nothing.)
  It's kept in memory only, so a shell restart while stopped forgets it.
- The source line names it ("Music Assistant · AirPlay · Ethernet"), and the
  play button shows pause, not stop: the sender resumes it. Bare AirPlay
  (neither set up, or another sender) keeps stop and "resume from the source".
- On a pause Music Assistant's AirPlay stream ends, and on resume it sends only
  "cliairplay" as the title. While the speaker has no more than a title, the
  card shows the sender's track (Music Assistant's with its cover; Roon gives
  no picture URL).
- Mute and unmute go to the sender too (Roon `transport:2/mute` on the zone's
  outputs, Music Assistant `players/cmd/volume_mute`). While an AirPlay
  sender plays, the speaker's own unmute snaps back (docs/quirks.md, "AirPlay
  sender owns mute"), so with bare AirPlay the button stays disabled with
  "Unmute from the AirPlay source".
- Seeking: click or drag along the progress bar (or `omarchy-shell kef-now seek
  <seconds>`). It goes to the sender (`transport/seek`, `players/cmd/seek`),
  and the bar shows the sender's position, while its track is the speaker's.
  Music Assistant seeks while its player plays or is paused.

- Roon's API is a websocket, which the shell can't open. `bin/kef-now-roon`
  (Python, standard library only) talks to the Core: SOOD discovery, MOO over
  the websocket, registration, `subscribe_zones`, `transport:2/control`. The
  service starts it while Roon is on and talks to it in JSON lines (see the
  helper's docstring).
- First connection: enable "KEF Now (Omarchy)" in Roon → Settings →
  Extensions. Roon's pairing token is kept in the keyring
  (`secret-tool … service kef-now key roon-token-<core id>`).
- Zone: by default the zone named like the speaker; Settings → Roon → Zone
  picks another (`roon.zone` in `settings.json`).
- Discovery and the firewall: Omarchy's `ufw` blocks incoming traffic, and a
  Core's reply to the network-wide search looks unsolicited to it, so "Find"
  usually comes back empty on Omarchy (macOS has no such block). Enter the
  Core's address instead (`roon.address`); asking that host directly gets its
  reply through. To make the search work, allow the replies:
  `sudo ufw allow proto udp from 192.168.0.0/16 port 9003`.

## Log

The service keeps a log in `~/.local/state/kef-now/kef-now.log`
(`$XDG_STATE_HOME/kef-now`). It records each write to the speaker with the
speaker's answer, connection changes, input, status and track changes, button
and key actions, and errors. It keeps the newest 2000 lines across restarts.
Settings → Log opens it in the default editor (`omarchy launch editor`) or
copies it all to the clipboard (`wl-copy`). Both work over IPC too:
`omarchy-shell kef-now openLog | copyLog | logPath`.

## Layout

```
apps/omarchy/
├── package.json, package-lock.json   build and test tools only (RxJS 7.8.2, esbuild, acorn, magic-string)
└── fvoska.kef-now/
    ├── manifest.json   service + bar-widget
    ├── Service.qml     ports (HTTP, processes, files, MPRIS, IPC) + the host of the store; IPC "kef-now"; makes the Settings and EQ windows
    ├── Panel.qml       bar icon + KeyboardPanel card (the player), IPC "fvoska.kef-now" (open, close, toggle, settings)
    ├── SettingsWindow.qml  the Settings window (FloatingWindow "KEF Now – Settings")
    ├── EqWindow.qml    the EQ window (calibrate, controls, profiles); with FanSettings.qml, LiveSweep.qml, FreqChart.qml, FilePicker.qml, WindowFocus.qml
    ├── assumptions.json  every value nobody has checked on the real speaker yet; ~/.config/kef-now/assumptions.json overrides it
    ├── core/           the logic, plain JS, no QML: events, reducer + slices/, selectors, effects/, store, validate, cli
    │   ├── eq/         the speaker's EQ block, its controls, KEF's subwoofer presets
    │   └── tune/       curves, the subwoofer's part, the plan of sweeps, the best fit, what the window shows
    ├── build/kef-core.js   GENERATED from core/ + Model.js + RxJS by tools/bundle.mjs; committed; do not edit
    ├── tools/          bundle.mjs (esbuild), hoist-vars.mjs, timers-inject.mjs
    ├── Model.js        pure rules ported from KefKit: parser, sources, LED colours, transport rules, volume step, avahi parsing, cliamp resolver
    ├── i18n/en.json    strings (other languages fall back to English)
    ├── bin/kef-now     hotkey helper; hands every other command to kef-now-cli
    ├── bin/kef-now-cli   the command line: asks the plugin (core/cli.js), waits, prints
    ├── bin/kef-now-send  signs a change and sends it over HTTPS, for firmware that refuses plain ones (Python only)
    ├── bin/kef-now-measure  sound devices, mic files, one sweep (play, record, analyse), and `check` (Python + NumPy)
    ├── bin/kef-now-fans  the PC's fans during a calibration; scripts/fans.sh installs a copy that runs as root (Python only)
    ├── bin/kef-now-roon  Roon helper
    ├── bin/roon-mpris    a Roon zone as an MPRIS player; loads kef-now-roon
    ├── systemd/roon-mpris.service  runs it; linked with systemctl enable
    ├── hypr/bindings.lua  volume-key bindings, loaded by the block install.sh adds
    ├── hypr/windows.lua   the Settings and EQ windows float, loaded by a second block install.sh adds
    └── tests/          node --test (core/, model, bundle, lint), test_*.py (helpers), measure-loopback.sh (real sweeps, virtual devices), qml/ (the windows and Service.qml in Qt), rx-shell.qml + rx-shell.sh, fake-cliamp-mpris.py
```

## How it works

Facts have one owner. An event says what happened (`speaker/polled`) or what
the user wants (`ui/volumeSet`). The flow is one way:

```
events → reducer (slices) → state → selectors / views → QML
            ▲                                  
            └── events from side effects (RxJS streams behind ports)
```

- **Events** (`core/events.js`): `{ type, ...payload }`. Facts have past-tense
  names. Wishes from the card, the window or IPC start with `ui/`.
- **Reducer** (`core/reducer.js`, `core/slices/*`): `reduce(state, event)` is
  pure. Each slice (settings, speaker, cliamp, mass, roon, sender, cover, ui)
  owns its part of the state. Time comes in as data on the event.
- **Selectors and views** (`core/selectors.js`): pure functions of the state.
  They give `barView`, `cardView` and `settingsView`. QML reads these views
  and calls `dispatch(event)`; it computes no product rule. A view that did not
  change is not set again, so QML does no work for it.
- **Effects** (`core/effects/*`): RxJS streams that watch the events and the
  state and do the work: the long-poll, volume write coalescing, Music
  Assistant, Roon, cliamp, the cover fetch, the log, saving settings. They
  reach the outside only through **ports** that `Service.qml` gives: HTTP,
  processes, files, MPRIS, OSD, timers. Their results come back as events.
- **Tests** run the same code in node with fake ports and RxJS's
  `TestScheduler`, so no test needs the shell or a speaker.

The service is a `service` plugin, so every monitor's bar shares one
connection. Each bar builds its own widget, and the widgets look the service up
with `bar.shell.serviceFor("fvoska.kef-now")`. It follows `SpeakerStore`:

- **Connection:** subscribe with `modifyQueue`, long-poll `pollQueue` (10 s),
  and re-read every path on (re)connect. Backoff is 1, 2, 4, 8, 15 s.
- **Echo suppression:** for every outstanding write to a path, the service
  remembers the value and drops the matching echo (2 s TTL).
- **Power and inputs:** power and input switches aren't applied optimistically;
  the echo is the state change. After an input switch, the input row is held
  for 2 s.
- **AirPlay:** pause sends `stop`, and the card shows a hint to resume at the
  source. Unmute is disabled while the AirPlay sender holds the mute.

Network use: plain HTTP to the speaker's address on the LAN, and nothing else.
While a speaker is set, one long-poll request is open at a time. Text from the
speaker is shown as plain text, and the card only loads `http(s)` cover URLs.

## Not ported (yet)

- Seeking on the speaker's own sources: the speaker API has no seek. The
  sender (Roon, Music Assistant) or cliamp seeks instead.
- Start at login: the shell starts the plugin with the session.

## Tests

```bash
make omarchy-test          # node --test on core/ and Model.js (with the bundle and lint tests), and the Roon helper's Python tests
make omarchy-test-window   # draws the EQ window and runs the real Service.qml in Qt, without the shell (needs qmlscene)
apps/omarchy/fvoska.kef-now/tests/measure-loopback.sh   # real sweeps through a private PipeWire, silent
make omarchy-test-shell    # runs build/kef-core.js inside Quickshell's JS engine (needs Quickshell)
omarchy plugin validate apps/omarchy/fvoska.kef-now
omarchy agent look plugin apps/omarchy/fvoska.kef-now
```
