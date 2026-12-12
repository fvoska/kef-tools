# `player:player/control`

## Path

`player:player/control` — the transport action: pause/play/next/previous/
stop, sent as a bare command, not a value read/write pair.

## Methods

- `GET /api/getData?path=player:player/control&roles=value` — read
  (returns `[null]`; there is no readable state here, see below)
- `GET /api/getData?path=player:player/control&roles=@all` — read the
  node description
- `POST /api/setData` with `"roles":"activate"` — write (the only role
  that actually executes a command)

## Query / body parameters

- `roles=value` (GET) — **observed**: always `[null]`. This path carries
  no readable value; current playback state lives at
  `player:player/data` (`docs/api/paths/player-player-data.md`), not here.
- `roles=@all` (GET) — **observed**: `{"type":"action","path":"player:player/control"}`.
- `roles=activate` (POST/setData) — **observed**: the role that runs a
  transport command. Body: `{"path":"player:player/control","roles":"activate","value":{"control":"<cmd>"}}`.
- `roles=value` (POST/setData) — **observed**: HTTP 500 `invalidPath`.
  Writing to this path requires the `activate` role; `value` is rejected
  outright rather than silently ignored.

## Request body (setData)

```
POST /api/setData HTTP/1.1
Content-Type: application/json

{"path":"player:player/control","roles":"activate","value":{"control":"pause"}}
```

`control` values tried: `pause`, `play`, `next`, `previous`, `stop`,
`playPause`, `togglePlayPause`.

## Response shape (per source)

**Google Cast** (Roon → Chromecast), **observed 2026-09-11**: `pause`,
`play`, `next`, `previous` all succeed and act on Roon (owner-confirmed
in the app). The now-playing payload for this source lists
`controls: {pause, next_, previous}` all `true`, matching what actually
works.

**AirPlay** (Roon → AirPlay), **observed 2026-09-11**:

- `pause` → HTTP 500:
  ```json
  {"error":{"name":"error","message":"Control is not supported"}}
  ```
- `stop` → `null` (200, accepted). `player:player/data.state` becomes
  `stopped`; the AirPlay stream ends and must be resumed at the sender
  (Roon) — the speaker cannot restart it.
- `play`, `playPause`, `togglePlayPause` → HTTP 500:
  ```json
  {"error":{"message":"Directory is empty. No playable items found."}}
  ```
- The AirPlay now-playing payload has no `controls` key at all — there
  is nothing in `player:player/data` to tell the caller which commands
  are safe to send; the working set (`stop` only) had to be found by
  probing.

**USB** (physical input), **observed 2026-09-11**: now-playing payload
carries `controls: {pause: false, next_: false, previous: false}` — no
transport is offered, consistent with a physical source having nothing
for the speaker to control.

## Behaviour

- Write-only in practice: nothing meaningful comes back from a `GET`,
  and the effect of a write can only be observed by re-reading
  `player:player/data.state` afterwards or watching the event queue.
- AirPlay effectively supports only `stop` as a transport action from
  the speaker side; pause/resume must happen at the AirPlay sender. This
  matches the behaviour of KEF Connect, which likewise only offers pause
  over AirPlay and requires resuming from the source.
- Idempotent — repeating the same accepted command (e.g. `stop` while
  already stopped) has not been observed to error.

## Quirks

- See `docs/quirks.md`: "AirPlay transport = stop only" and "AirPlay
  sender owns mute and volume while muted" (related: AirPlay ownership
  of playback state generally).

## Source

- pykefcontrol (`_send_command` and playlogic path names), confirmed and
  extended by direct probe — the per-source command matrix above is not
  documented upstream and came entirely from probing this speaker.

## Last verified

- Firmware: 2.1.86 (`LSXIILT_V2186`)
- Speaker model: KEF LSX II LT (SP4077)
- Date: 2026-09-11
