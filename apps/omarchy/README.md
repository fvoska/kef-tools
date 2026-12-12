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
starts the service. Because the plugin is linked, the shell picks up a saved
change to `Panel.qml` straight away. The service is only rebuilt when the
plugin is re-enabled, so run `make omarchy-install` again after you change
`Service.qml` or `Model.js`.

On first open, the card searches the network for KEF speakers
(`avahi-browse -tpr _airplay._tcp`, keeping entries whose TXT record says
`manufacturer=KEF`, as the macOS app's Bonjour search does). You can also
enter the address by hand. Settings are kept in
`~/.local/state/kef-now/settings.json`:

```json
{ "host": "192.168.1.22", "volumeStep": 2, "limitMin": -1, "limitMax": -1 }
```

`limitMin` / `limitMax` (-1 = off) are the optional volume limits from the
macOS app. The slider, the wheel and the hotkeys stop at them. They have no UI
yet; edit the file and the service picks it up.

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
| Card: S | Settings (speaker, volume step) |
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

Bind them in `~/.config/hypr/bindings.lua` (Omarchy's Lua bindings), for
example the macOS app's ⌃⌥↑/↓:

```lua
o.bind("CTRL + ALT + UP", "KEF volume up", "kef-now up", { repeating = true })
o.bind("CTRL + ALT + DOWN", "KEF volume down", "kef-now down", { repeating = true })
```

…or take over the keyboard's volume keys outright (`o.rebind` replaces Omarchy's default binding):

```lua
o.rebind("XF86AudioRaiseVolume", "KEF volume up", "kef-now up", { locked = true, repeating = true })
o.rebind("XF86AudioLowerVolume", "KEF volume down", "kef-now down", { locked = true, repeating = true })
o.rebind("XF86AudioMute", "KEF mute", "kef-now mute", { locked = true })
```

Holding a key doesn't flood the speaker: volume writes are coalesced to one
every 100 ms, newest value wins.

The underlying IPC is `omarchy-shell kef-now <volumeUp|volumeDown|mute|playPause|next|previous|power|setVolume N|status|reload>`.
`omarchy-shell fvoska.kef-now <open|close|toggle>` drives the card.

## Layout

```
fvoska.kef-now/
├── manifest.json   service + bar-widget
├── Service.qml     the one speaker connection: event queue long-poll, state, writes, IPC "kef-now"
├── Panel.qml       bar icon + KeyboardPanel card (player and settings pages), IPC "fvoska.kef-now"
├── Model.js        pure logic ported from KefKit: parser, sources, LED colours, transport rules, volume step, avahi parsing
├── i18n/en.json    strings (other languages fall back to English)
├── bin/kef-now     hotkey helper
└── tests/          node --test, using the macOS app's speaker fixtures
```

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

- Roon zone metadata and seeking (`RoonKit`). The speaker API has no seek, so
  the progress bar is read-only.
- Volume limit controls in the UI (the settings file supports them).
- Start at login: the shell starts the plugin with the session.

## Tests

```bash
make omarchy-test          # node --test on Model.js
omarchy plugin validate apps/omarchy/fvoska.kef-now
omarchy agent look plugin apps/omarchy/fvoska.kef-now
```
