# Capture Findings Log

> Running log of what was learned from mitmproxy capture sessions
> against the KEF Connect app. Newest at the top. Cross-link entries to
> per-path cards in `docs/api/paths/` and to `docs/quirks.md` for
> behavioural weirdness.

## Format

```markdown
## YYYY-MM-DD — <feature exercised>

- Flow file: `docs/capture/flows/<file>.flows`
- App version: <version from app's about screen>
- Firmware: <from settings:/kef/host/speakerStatus>

### New paths

- `<namespace:path>` — what it does, R/W, observed request/response

### Confirmed-as-claimed paths

- `<namespace:path>` — already in endpoints.md as rumored, now verified

### Surprises / quirks

- Anything unexpected. Promote to `docs/quirks.md` if cross-cutting.
```

---

## 2026-09-11 — Cycling every input on the LSX II LT (event queue capture)

- Flow file: none (event-queue listener, `modifyQueue` + `pollQueue`)
- App version: n/a (inputs switched with the remote / KEF Connect)
- Firmware: 2.1.86

### Confirmed-as-claimed paths

- `settings:/kef/play/physicalSource` — values captured while cycling:
  `bluetooth`, `tv`, `optical`, `usb`, `wifi`. **`optical`, not
  pykefcontrol's `optic`.** Not seen on the LT (no such inputs):
  `coaxial`, `analog`; `standby` is only known as the value the app
  writes to power off.
- `player:player/data` for physical inputs — `mediaRoles.title` and
  `serviceID` are the input's own name and are **not** the same as the
  physicalSource value: `bluetooth`/`bluetooth`, `tv`/`TV`,
  `optical`/`Optical`, `usb`/`usb`. `playLogicPath` is
  `kef:/playlogic` for all of them. Each switch emits `state:
  transitioning` (title null) followed within a second by `state:
  playing`, even with nothing connected to the input. Switching back to
  `wifi` with no stream emits `state: stopped` with null roles.

### Surprises / quirks

- The first sighting of `optical` was indirect: KEF Now rendered the raw
  value in its headline ("optical input") because it only knew `optic`.
  Confirmed by direct capture the same day. The app now normalises
  spellings in one place (`PhysicalSource.kind`).

---

## 2026-09-11 — Network medium for the source line (curl, no mitmproxy)

- Flow file: none (direct API exercise)
- App version: n/a
- Firmware: 2.1.86

### Confirmed-as-claimed paths

- `network:info` — R, full status object; `networkInfo.wired.state`
  `up` + `cableConnected: true` with `networkInfo.wireless.state`
  `down` on a cabled speaker. Card: `docs/api/paths/network-info.md`.
  Accepted by `modifyQueue` as a subscription; push-on-change
  **unverified**.
- `network:netInterface/macAddress` — does not exist on this firmware
  (`CMAbstractWorker::invalidPath`). MACs are inside `network:info`
  instead.

### Surprises / quirks

- `settings:/kef/play/physicalSource` says `wifi` while the speaker is
  on Ethernet with Wi-Fi down. The value means "network input", not the
  medium; KEF Now now labels it from `network:info`.

---

## 2026-09-11 — KEF Now acceptance (curl + app, no mitmproxy)

- Flow file: none (direct API exercise)
- App version: KEF Connect (for cross-checking values only)
- Firmware: 2.1.86 (`settings:/version` → `2.1.86.0xdc74e88`, `settings:/releasetext` → `LSXIILT_V2186`), model `SP4077`

### New paths

- `settings:/mediaPlayer/mute` — RW bool envelope; write verified: acknowledged with `{"timestamp":1789121045735,"value":{"type":"bool_","bool_":true}}`; behaves as a plain setter (true/false sequences honoured) except while an AirPlay stream holds the speaker muted, where writes are acknowledged but revert — see the AirPlay-muted quirk below.
- `settings:/kef/play/physicalSource` — R, `{"type":"kefPhysicalSource","kefPhysicalSource":"wifi"}`
- `settings:/kef/host/volumeStep` — R, `i16_` 2
- `settings:/kef/host/volumeLimit` — R, `bool_`
- `settings:/releasetext` — R, firmware release string
- `player:player/data/playTime` — R, `i64_` ms; event every ~1 s while playing
- `/api/event/modifyQueue` + `/api/event/pollQueue` — event queue, see `docs/api/events.md`

### Confirmed-as-claimed paths

- `player:volume` — RW; `POST /api/setData` JSON body works, response `true`
- `player:player/data` — R; shapes for AirPlay and Google Cast in `docs/api/paths/player-player-data.md`
- `player:player/control` — W, role `activate`, `{"control":"pause"|"next"|"previous"}`: Google Cast (Roon → Chromecast) confirms `pause`, `play`, `next`, `previous` all act on Roon. AirPlay (Roon → AirPlay): `pause` → HTTP 500 `"Control is not supported"`; only `stop` works (accepted, ends the stream, must be resumed at the AirPlay sender); `play`/`playPause`/`togglePlayPause` → HTTP 500 `"Directory is empty. No playable items found."` See `docs/api/paths/player-player-control.md`.
- `settings:/kef/host/maximumVolume`, `settings:/deviceName`, `settings:/version`, `settings:/kef/host/modelName`, `settings:/kef/host/speakerStatus` — R as claimed

### Surprises / quirks

- `player:source`, `player:mute`, `settings:/kef/play/physical/source`, `settings:/kef/host/standbyTime` do not exist on this firmware (HTTP 500 `invalidPath`).
- Value envelopes are scalars (`"i32_":30`), not arrays.
- Google Cast from Roon carries no track metadata, only `serviceNameOverride: "Casting Roon"`; AirPlay carries title/artist/album/cover.
- Own `setData` writes echo back as events: yes — a write from the same client that holds the queue subscription produces an `itemType: "update"` event indistinguishable from an external change; KEF Now suppresses it by matching echoed values against a short-lived record of its own in-flight writes. See `docs/api/events.md`.

---

## 2026-12-26 — EQ over the API (`kef-now check --write`)

- Flow file: none (direct API exercise)
- App version: none
- Firmware: 2.2.91 (`settings:/version` → `2.2.91.0xee64ab7`), model `SP4077`

### New paths

- `kef:dsp/editValue` — R by `/api/getRows`, the range and step of each EQ control.

### Confirmed-as-claimed paths

- `kef:eqProfile/v2` — R: the format pykefcontrol describes, with its ranges. The crossovers go by 2.5 Hz, not 5.
- `settings:/kef/dedicatedEqProfiles` — RW: a profile for each of seven inputs. Written (signed) for six, and in force when the input was selected. See
  `docs/api/paths/eq-inputs.md`.

### Surprises / quirks

- Writing `kef:eqProfile/v2` over plain HTTP: 401 `Forbidden`, in three forms. See `docs/quirks.md`.
- The same change signed, over HTTPS on port 4430: taken, and reported 40 ms later. See `docs/api/overview.md`, "Signed changes".
- Inputs can have a profile without id and name, and these are not all the same EQ.

<!-- Append new sessions above this line -->
