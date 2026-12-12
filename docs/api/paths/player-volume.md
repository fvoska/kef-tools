# `player:volume`

## Path

`player:volume` — current playback volume, expressed as an integer from
0 up to `settings:/kef/host/maximumVolume`.

## Methods

- `GET /api/getData?path=player:volume&roles=value` — read current volume
- `POST /api/setData` — set volume (JSON body, see below)

## Query parameters

- `roles=value` — returns the raw integer in an envelope
- `roles=@all` — returns the full node description (verified on other
  settings paths, e.g. `settings:/mediaPlayer/mute` — see
  `docs/api/overview.md`; not separately re-verified on `player:volume`
  itself but the shape is consistent)

## Request body (setData)

**Observed** (firmware 2.1.86, 2026-09-11): JSON body, not a query
string:

```
POST /api/setData HTTP/1.1
Content-Type: application/json

{"path":"player:volume","roles":"value","value":{"type":"i32_","i32_":30}}
```

Response body: `true`. This replaces the earlier `?path=...&value=...`
query-string hypothesis — that shape was never confirmed and does not
match what the speaker accepts.

## Response shape

**Observed** (firmware 2.1.86, 2026-09-11):

```json
[{"type":"i32_","i32_":30}]
```

The envelope value is a scalar (`"i32_":30`), not an array
(`"i32_":[30]}` as earlier community examples suggested).

## Behaviour

- **Range:** 0 up to `settings:/kef/host/maximumVolume` (**observed**
  100 on this speaker), not a fixed 0–100.
- **Side effects:** writes made from the app slider, and IR remote
  changes, arrive as events on the event queue (`docs/api/events.md`)
  for any client subscribed to `player:volume`. A client's own writes
  echo back the same way — see "own writes echo as events" in
  `docs/quirks.md`.
- **Persists across reboot:** unknown — not tested this session.

## Quirks

- **AirPlay-muted caveat (observed 2026-09-11):** once the speaker is
  muted while an AirPlay stream is active, a `setData` write to
  `player:volume` is acknowledged (`true`) but the volume value snaps
  back to its pre-write level within about a second — the write does not
  actually take effect. The same happens to
  `settings:/mediaPlayer/mute` writes in that state — see
  `docs/quirks.md`: "AirPlay sender owns mute and volume while muted".
  With the AirPlay stream stopped, volume and mute writes behave as
  normal setters again.
- Mute and volume are independent: `settings:/mediaPlayer/mute=true`
  does not reset `player:volume` to 0.

## Source

- First seen: [pykefcontrol](https://github.com/N0ciple/pykefcontrol) — `set_volume()` / `get_volume()`
- Cross-confirmed: Home Assistant integration, HomeSeer thread
- Verified against the real speaker in the 2026-09-11 baseline run.

## Last verified

- Firmware: 2.1.86 (`LSXIILT_V2186`)
- Speaker model: KEF LSX II LT (SP4077)
- Date: 2026-09-11
