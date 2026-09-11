# KEF Now: macOS menu bar app for the LSX II LT

Date: 2026-09-11. Status: design approved in chat, spec for review.

## 1. Goal

A macOS status bar app. Clicking its icon opens a small widget that shows
what the speaker is playing (title, artist, album, cover art, source, play
state, progress), offers play/pause, previous, next, and a volume slider
with mute. Volume and mute go through the KEF network API only. The widget
stays in sync with changes made elsewhere (IR remote, KEF Connect app,
streaming source) through the speaker's event queue.

Not in scope for v1: OS volume integration (see
`docs/ideas/os-volume-sync.md`), source switching, standby/power control,
Bonjour discovery, multiple speakers.

## 2. Observed API facts (LSX II LT, firmware 2.1.86, model SP4077)

All items below were exercised on 2026-09-11 against 192.168.1.22 unless
marked **to verify**.

Transport

- Reads: `GET /api/getData?path=<path>&roles=value`. Works on both
  `http://<ip>:80` and `https://<ip>:4430` (self-signed cert). v1 uses
  HTTP :80 because cover art URLs are served from :80 anyway.
- Writes: `POST /api/setData` with JSON body
  `{"path":"player:volume","roles":"value","value":{"type":"i32_","i32_":30}}`.
  Response body is `true`.
- Unknown path: HTTP 500 with
  `{"error":{"name":"CMAbstractWorker::invalidPath",...}}`.

Paths used by the app

| Path | Read shape | Write | Notes |
|---|---|---|---|
| `player:volume` | `{"type":"i32_","i32_":30}` | yes, same envelope | 0..maximumVolume |
| `settings:/mediaPlayer/mute` | `{"type":"bool_","bool_":false}` | **to verify** `{"type":"bool_","bool_":true}` | `player:mute` does not exist |
| `settings:/kef/host/maximumVolume` | `i32_` 100 | no | slider upper bound |
| `settings:/kef/host/volumeStep` | `i16_` 2 | no | step for +/- buttons |
| `settings:/kef/play/physicalSource` | `{"type":"kefPhysicalSource","kefPhysicalSource":"wifi"}` | no (v1) | values seen: `wifi`; pykefcontrol lists `bluetooth`, `tv`, `optic`, `coaxial`, `analog`, `standby`; USB value **to verify** |
| `settings:/kef/host/speakerStatus` | `{"type":"kefSpeakerStatus","kefSpeakerStatus":"powerOn"}` | no | show standby state |
| `settings:/deviceName` | `string_` "KEF LSX II LT" | no | widget header |
| `player:player/data` | object, see below | no | now playing |
| `player:player/data/playTime` | `{"type":"i64_","i64_":315800}` | no | elapsed ms |
| `player:player/control` | `[null]` | **to verify** role `activate`, value `{"control":"pause"|"next"|"previous"}` (pykefcontrol) | `pause` toggles play/pause |

Now-playing shapes (`player:player/data`, `roles=value`, array with one object)

- Common: `state` (`"playing"`, others **to verify**: `"paused"`, `"stopped"`),
  `status.duration` (ms, `0` when unknown), `mediaRoles.title` (service name:
  `"AirPlay"`, `"Google Cast"`), `mediaRoles.mediaData.metaData.serviceID`
  (`"airplay"`, `"googlecast"`), `playId`.
- AirPlay (metadata present): `trackRoles.title`,
  `trackRoles.mediaData.metaData.artist`, `.album`, `trackRoles.icon` (cover
  URL, `http://<ip>:80/file/stream/...`, `image/jpeg`),
  `trackRoles.mediaData.activeResource.{sampleFrequency,bitsPerSample,nrAudioChannels,duration}`.
  No `controls` key.
- Google Cast from Roon (no track metadata): `trackRoles.mediaData.metaData.externalAppName`
  `"Roon"`, `serviceNameOverride` `"Casting Roon"`, no title/artist/album/icon,
  `status.duration` `0`. Has `controls: {pause:true, next_:true, previous:true, playMode:{}}`.
- Rule: every field is optional. Missing title falls back to
  `serviceNameOverride`, then `mediaRoles.title`, then the physical source
  name. Missing `controls` means "unknown, keep buttons enabled"; present
  `controls` disables buttons whose flag is `false` or absent.

Event queue

- Subscribe: `POST /api/event/modifyQueue` body
  `{"subscribe":[{"path":"player:volume","type":"itemWithValue"},...],"unsubscribe":[]}`.
  Response is a JSON string with braces, e.g. `"{eb808ddc-...}"`. Pass it
  verbatim (braces included) as `queueId`.
- Poll: `GET /api/event/pollQueue?queueId={uuid}&timeout=10`. Blocks up to
  `timeout` seconds, returns an array of
  `{"itemType":"update","itemValue":<value envelope>,"path":"<path>","rowsEvents":[]}`.
  `player:player/data/playTime` updates about once per second while playing.
- Queue lifetime: pykefcontrol recreates the queue if more than 50 s pass
  between polls; treat any non-200 or decode error as "queue lost".
- Echo: **to verify** whether our own `setData` writes come back as events.
  The design assumes they do and suppresses them.

## 3. Architecture

Swift Package at `apps/macos/` with two targets plus tests. Toolchain:
Xcode 26.6, Swift 6.3, deployment target macOS 14.

```
apps/macos/
├── Package.swift
├── Sources/KefKit/            # library, no UI, fully unit-testable
│   ├── KefClient.swift        # getData / setData / modifyQueue / pollQueue over URLSession
│   ├── Models.swift           # Volume, Mute, PhysicalSource, SpeakerStatus, NowPlaying, PlayerEvent
│   ├── NowPlayingParser.swift # tolerant decoding of player:player/data
│   ├── EventLoop.swift        # subscribe → poll → apply, with reconnect
│   └── SpeakerStore.swift     # @Observable state + write coalescing + echo suppression
├── Sources/KefNow/            # SwiftUI executable
│   ├── KefNowApp.swift        # MenuBarExtra(.window)
│   ├── NowPlayingView.swift
│   ├── TransportView.swift
│   ├── VolumeView.swift
│   ├── SettingsView.swift     # speaker address
│   └── Resources/Info.plist   # LSUIElement, ATS local-network exception, NSLocalNetworkUsageDescription
├── Tests/KefKitTests/
│   ├── Fixtures/              # JSON captured from the speaker (airplay, googlecast, volume, mute, events)
│   ├── NowPlayingParserTests.swift
│   ├── KefClientTests.swift   # URLProtocol stub
│   └── SpeakerStoreTests.swift
└── scripts/bundle.sh          # swift build -c release → KEF Now.app with Info.plist, ad-hoc codesign
```

### Components

**KefClient** (actor). Base URL from a `host` string. Methods:
`getData(path) -> Data`, `setData(path, roles, value: Encodable)`,
`subscribe(paths) -> queueId`, `poll(queueId, timeout) -> [PlayerEvent]`.
Uses one `URLSession` with a 15 s request timeout for reads/writes and
`timeout + 5` s for polls. Errors: `KefError.transport(URLError)`,
`.http(status, body)`, `.invalidPath(path)`, `.decode(path, underlying)`.

**Models**. Plain structs. `NowPlaying { state, title, artist, album,
coverURL, durationMs, serviceName, serviceID, controls: Controls? }`,
`Controls { pause, next, previous: Bool }`. `PhysicalSource` is a string
wrapper with a display name table and an `.unknown(raw)` case, never an
exhaustive enum, because USB and other values are unverified.

**NowPlayingParser**. Decodes `player:player/data` with every field
optional, applying the fallback rule from section 2. Unit-tested against
both captured fixtures and an empty object.

**EventLoop**. `AsyncStream<PlayerEvent>`. Subscribes to: `player:volume`,
`settings:/mediaPlayer/mute`, `settings:/kef/play/physicalSource`,
`settings:/kef/host/speakerStatus`, `settings:/kef/host/maximumVolume`,
`player:player/data`, `player:player/data/playTime`. Loop: poll with
`timeout=10`; on error, mark disconnected, wait with backoff (1, 2, 4, 8,
max 15 s), resubscribe, refetch all paths, continue. A successful poll
resets backoff and marks connected.

**SpeakerStore** (`@MainActor @Observable`). Holds `volume`, `maxVolume`,
`isMuted`, `source`, `status`, `nowPlaying`, `playTimeMs`, `connection`
(`.connecting`, `.connected`, `.reconnecting(Error)`), `host`. On start:
initial `getData` for every subscribed path, then runs `EventLoop` and
applies events. Writes:

- `setVolume(_:)` from the slider: updates `volume` immediately (optimistic),
  schedules a coalesced write at most every 100 ms, last value wins, clamped
  to `0...maxVolume`.
- `toggleMute()`, `playPause()`, `next()`, `previous()`: immediate writes.
- Echo suppression: a small set of "pending expected values" per path.
  An incoming event whose value equals a pending expected value is dropped
  and the entry cleared. Entries expire after 2 s so a lost echo cannot
  block real updates.
- Write failure: revert the optimistic value to the last known speaker
  value and surface a transient error line in the widget.

**Views**. `MenuBarExtra("KEF Now", systemImage: "hifispeaker.2")` with
`.menuBarExtraStyle(.window)`, fixed width about 320 pt. Contents top to
bottom: header (device name, connection dot, gear); cover art
(`AsyncImage`, fallback `music.note`) with title/artist/album; source and
service line (for example "AirPlay · Wi-Fi"); progress bar with elapsed
and total when `durationMs > 0`; transport row; volume row (mute button,
slider 0...maxVolume, numeric value). Standby status replaces the
now-playing block with a "Standby" label. Settings is a sheet with a host
text field and a "Test" button that calls `getData(settings:/deviceName)`.

**Persistence**. `host` in `UserDefaults` (`kefHost`), default
`192.168.1.22`.

**Bundling**. `scripts/bundle.sh` builds release, creates
`build/KEF Now.app/Contents/{MacOS,Resources}`, copies the binary and
`Info.plist`, runs `codesign --force --sign -` (ad-hoc). `Info.plist` sets
`LSUIElement = true`, `NSAppTransportSecurity.NSAllowsLocalNetworking = true`
(plain HTTP to the speaker and cover art), and
`NSLocalNetworkUsageDescription`.

## 4. Data flow

```
launch → SpeakerStore.start()
       → KefClient.getData × 7 → populate state → connection = .connected
       → EventLoop.subscribe → poll loop ──events──▶ store.apply(event)
user drag slider → store.setVolume → optimistic update → coalesced setData player:volume
                                                        → expected["player:volume"] = v
speaker event player:volume = v → matches expected → dropped
IR remote → speaker event player:volume = w → store.volume = w → slider moves
```

## 5. Error handling

- Speaker unreachable at launch: widget shows "Connecting to <host>…" and
  the gear; the loop retries with backoff. No modal dialogs.
- Poll failure mid-session: `connection = .reconnecting`, small amber dot,
  state kept as last known, controls stay enabled; writes that fail revert.
- Invalid path (firmware difference): logged once per path via `os.Logger`,
  the field shows as unknown, the app keeps running.
- Cover art fetch failure: placeholder icon, no retry storm (`AsyncImage`
  default behaviour).
- Speaker in standby: transport and slider disabled, "Standby" label.

## 6. Testing

- `swift test` in `apps/macos/`: parser tests on the two captured fixtures
  and on edge cases (empty object, missing `trackRoles`, unknown source
  string); client tests with a `URLProtocol` stub asserting request
  method, path, query, body, and `queueId` passthrough with braces; store
  tests for coalescing (many `setVolume` calls → one write), echo
  suppression, expiry, and revert on write failure.
- Manual acceptance against the speaker, recorded in
  `docs/capture/findings.md`:
  1. Launch, widget shows current volume, mute, source, and Roon over
     AirPlay with cover art within 2 s.
  2. Press volume on the IR remote → slider moves within 1 s.
  3. Drag slider → `python tools/watch.py player:volume` follows; the KEF
     Connect app shows the same value.
  4. Play/pause, next, previous act on Roon over AirPlay and over Google
     Cast (**verifies** the control write and the AirPlay controls rule).
  5. Switch Roon from AirPlay to Google Cast → widget falls back to
     "Casting Roon" with no art and no progress, buttons stay enabled.
  6. Pull the speaker's Ethernet for 20 s → amber dot, then recovery
     without restart.

## 7. Docs to update alongside

- `docs/api/endpoints.md`: mark observed paths, remove `player:source`,
  `player:mute`, `settings:/kef/play/physical/source`,
  `settings:/kef/play/physical/inputSource`; add `settings:/mediaPlayer/mute`,
  `settings:/kef/play/physicalSource`, `settings:/kef/host/volumeStep`,
  `settings:/kef/host/volumeLimit`, `player:player/data/playTime`,
  `settings:/releasetext`.
- `docs/api/overview.md`: `setData` body format observed; HTTPS :4430 noted.
- New `docs/api/events.md`: the queue protocol from section 2.
- New `docs/api/paths/player-player-data.md`: both captured shapes.
- `README.md`: link to `apps/macos/`.
