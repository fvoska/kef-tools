# `player:player/data`

## Path

`player:player/data` — the now-playing record: play state, service,
track metadata, available controls.

## Methods

- `GET /api/getData?path=player:player/data&roles=value` — read
- Also delivered via the event queue (`docs/api/events.md`) as
  `itemValue`, with own writes echoing back like every other subscribed
  path.

## Query parameters

- `roles=value` — the only role observed for this path

## Response shape

Three shapes captured directly from the speaker and stored as fixtures
in `apps/macos/Tests/KefKitTests/Fixtures/` (`player-data-airplay.json`,
`player-data-googlecast.json`, `player-data-usb.json`). Trimmed below to
the keys the app and this doc care about — the fixture files hold the
untrimmed captures.

AirPlay (Roon → AirPlay), **observed 2026-09-11**:

```json
[{"status":{"duration":219000},"state":"playing","trackRoles":{"title":"Dr. Music","mediaData":{"metaData":{"album":"Extraterrestrial Live","artist":"Blue Öyster Cult"}},"icon":"http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e"},"mediaRoles":{"title":"AirPlay","mediaData":{"metaData":{"live":true,"serviceID":"airplay","playLogicPath":"airplay:playlogic"}}}}]
```

Google Cast (Roon → Chromecast), **observed 2026-09-11**:

```json
[{"controls":{"pause":true,"next_":true,"previous":true},"status":{"duration":0},"state":"playing","trackRoles":{"mediaData":{"metaData":{"externalAppName":"Roon","serviceNameOverride":"Casting Roon"}}},"mediaRoles":{"title":"Google Cast","mediaData":{"metaData":{"serviceID":"googlecast","playLogicPath":"googlecastlite:playlogic"}}}}]
```

USB (physical input), **observed 2026-09-11**:

```json
[{"controls":{"pause":false,"next_":false,"previous":false},"state":"playing","trackRoles":{"title":"usb","mediaData":{"metaData":{"serviceID":"usb","playLogicPath":"kef:/playlogic"}}},"mediaRoles":{"title":"usb","mediaData":{"metaData":{"serviceID":"usb","playLogicPath":"kef:/playlogic"}}}}]
```

## Behaviour

- Every field is optional. AirPlay carries title/artist/album/cover but
  no `controls`; Google Cast carries `controls` but no track metadata;
  USB carries neither metadata nor working `controls` (all `false`).
- `status.duration` and `player:player/data/playTime` are milliseconds;
  `duration` is `0` when unknown (Google Cast).
- `trackRoles.icon` is a plain-HTTP JPEG served by the speaker itself on
  port 80, not by the source device.
- `trackRoles.mediaData.metaData.playLogicPath` marks a **physical**
  input when it points at `kef:/playlogic` (USB, and by the same
  pattern the other physical inputs — optical, Bluetooth, aux, TV).
  Network sources use a service-specific play-logic path instead
  (`airplay:playlogic`, `googlecastlite:playlogic`). KEF Now uses this
  marker to decide whether to show transport controls at all — see the
  behaviour note in `apps/macos/README.md`.
- `state` values **observed**: `playing`, `stopped` (AirPlay, after a
  `stop` transport command — see `docs/api/paths/player-player-control.md`).
  Other values (e.g. `paused`) not observed on this firmware: AirPlay has
  no working pause (only stop), and Google Cast's `pause` command was
  not independently confirmed to change `state` during this session.

## Source

- pykefcontrol (`get_song_information`), confirmed by direct probe.

## Last verified

- Firmware: 2.1.86 (`LSXIILT_V2186`)
- Speaker model: KEF LSX II LT (SP4077)
- Date: 2026-09-11
