# KEF Now: macOS menu bar app for the LSX II LT

Date: 2026-09-11. Status: design approved in chat, spec for review.

## 1. Goal

A macOS status bar app. Clicking its icon opens a small widget that shows
what the speaker is playing (title, artist, album, cover art, source, play
state, progress), offers play/pause, previous, next, and a volume slider
with mute. Volume and mute go through the KEF network API only. The widget
stays in sync with changes made elsewhere (IR remote, KEF Connect app,
streaming source) through the speaker's event queue.

First run: with no speaker configured the widget shows a setup screen that
searches the local network for KEF speakers and lists what it finds, and
always offers manual IP entry. The same picker sits in Settings, so the
speaker can be changed later.

Not in scope for v1: OS volume integration (see
`docs/ideas/os-volume-sync.md`), source switching, standby/power control,
multiple speakers at once.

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
  name.
- Transport rule (mirrors the KEF Connect app, confirmed by the owner on
  2026-09-11): when `controls` is present, each button follows its flag.
  When `controls` is absent and `serviceID` is `airplay`, only pause is
  available and only while `state` is `playing`; previous and next are
  disabled, and once paused nothing can be resumed from the speaker side,
  so play/pause is disabled too and the widget shows "Paused. Resume from
  the AirPlay source." When `controls` is absent for any other service or a
  physical input (USB, optical, HDMI), all transport buttons are disabled.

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

Discovery (observed with `dns-sd` on 2026-09-11)

- The speaker advertises `_airplay._tcp` as "KEF LSX II LT" with TXT
  `manufacturer=KEF`, `model=LSX II LT`, `fv=p20.2.1.86.0xdc74e88`, host
  `lsxlite-8417150a062b.local.`, port 7000. It also advertises `_raop._tcp`,
  `_googlecast._tcp`, `_http._tcp` ("KEF LSX II LT") and
  `_spotify-connect._tcp`.
- Discovery browses `_airplay._tcp` with TXT records, keeps results whose
  `manufacturer` is `KEF`, resolves each to an IPv4 address, then confirms it
  over the HTTP API by reading `settings:/deviceName` and
  `settings:/kef/host/modelName`. Only confirmed speakers are listed.
- macOS requires `NSBonjourServices` (`_airplay._tcp`) and
  `NSLocalNetworkUsageDescription` in `Info.plist` for Bonjour browsing.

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
│   ├── SpeakerStore.swift     # @Observable state + write coalescing + echo suppression
│   └── SpeakerDiscovery.swift # Bonjour browse (_airplay._tcp, manufacturer=KEF) → resolve → HTTP confirm
├── Sources/KefNow/            # SwiftUI executable
│   ├── KefNowApp.swift        # MenuBarExtra(.window)
│   ├── AppModel.swift         # host (nil = first run) + store lifecycle
│   ├── SetupView.swift        # first-run: discovered speakers + manual IP
│   ├── SpeakerPickerView.swift# shared list of discovered speakers with "Use"
│   ├── NowPlayingView.swift
│   ├── TransportView.swift
│   ├── VolumeView.swift
│   ├── SettingsView.swift     # speaker address + picker
│   └── (Support/Info.plist)   # LSUIElement, ATS exception, NSLocalNetworkUsageDescription, NSBonjourServices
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
  The views gate the transport buttons with `NowPlaying.transport`
  (`TransportAvailability { previous, next, playPause, hint }`), computed
  from the transport rule in section 2.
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

**SpeakerDiscovery** (`@MainActor @Observable`). Takes a `SpeakerLocator`
(yields candidate IPv4 hosts; the default `BonjourSpeakerLocator` browses
`_airplay._tcp` with `NWBrowser`, filters TXT `manufacturer=KEF`, resolves
each service with a short `NWConnection` to read the remote IPv4) and a
confirm function (default: `KefClient` reads `settings:/deviceName` and
`settings:/kef/host/modelName`). Exposes `speakers: [DiscoveredSpeaker]`
(deduplicated by host, sorted by name) and `isSearching`. Unit-tested with
an injected locator and a fake API.

**SetupView / SpeakerPickerView**. Shown instead of the widget when no host
is configured: a title, the picker (spinner and "Searching for speakers…"
until something is confirmed, then rows of name, model and IP with a "Use"
button), and a manual IP field with "Connect". Settings reuses the picker
above its address field.

**Persistence**. `host` in `UserDefaults` (`kefHost`); absent means first
run and the setup screen is shown. No default address.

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

- No speaker configured: the setup screen; nothing is polled until a host
  is chosen.
- Discovery finds nothing (no Bonjour on the network, speaker asleep): the
  picker keeps its spinner and the manual field is always available.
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
  4. Over Google Cast: play/pause, next, previous all act on Roon. Over
     AirPlay: previous and next are disabled, pause stops playback, then
     play/pause is disabled and the "Resume from the AirPlay source" caption
     shows until Roon resumes (**verifies** the control write and the
     transport rule).
  5. Switch Roon from AirPlay to Google Cast → widget falls back to
     "Casting Roon" with no art and no progress, buttons stay enabled.
  6. Pull the speaker's Ethernet for 20 s → amber dot, then recovery
     without restart.
  7. `defaults delete com.fvoska.kefnow kefHost`, relaunch → setup screen;
     "KEF LSX II LT · SP4077 · 192.168.1.22" appears within a few seconds;
     "Use" connects and the widget appears. Manual entry of the same IP works
     too.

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
