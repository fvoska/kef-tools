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

<!-- Append new sessions above this line -->
