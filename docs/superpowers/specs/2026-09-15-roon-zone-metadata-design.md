# KEF Now: Roon zone as the primary now-playing source

Date: 2026-09-15. Status: implemented and confirmed working by the owner on
2026-09-15 (pairing, zone metadata, transport, seeking, collapsible Settings).
The assumptions in section 8 stand as built.

## 1. Goal

KEF Now connects to the user's Roon Core as a Roon extension. A dropdown
in Settings lists the Core's zones; the user picks the zone that plays to
the speaker (optional). While a zone is selected and reachable, the widget
takes track metadata (title, artist, album, cover art, progress, play
state) and the play/pause, previous and next buttons from that Roon zone.
When no zone is selected, or the Core or the zone is unavailable, the
widget falls back to the speaker's own KEF API as today.

Volume, mute, power and input selection always go through the KEF API,
whatever the metadata source. The speaker is the one device that knows
its own volume, and the KEF path has no pairing dependency.

Why: over AirPlay the speaker cannot resume a paused stream and reports
no track skipping (see `apps/macos/README.md`, "AirPlay pause = stop"),
and over Google Cast Roon sends no track metadata at all ("Casting
Roon"). Roon's own transport API has none of these gaps.

Added 2026-09-15 (owner request): seeking within the track through Roon. The
progress bar becomes a scrubber when the zone allows seeking; the store applies
the new position locally at once so the bar does not snap back before the
Core's next seek update.

Out of scope: Roon volume control, zone grouping, queue browsing,
selecting Roon as an audio *input* (the zone only supplies metadata and
transport), more than one Core.

## 2. Verified protocol facts (Roon Core 2.71 build 1683, 2026-09-15)

Verified on this LAN against Core "nucbuntu" (192.168.1.41) with the
reference `@roonlabs/node-roon-api` sources and a read-only spike
(register with an existing token, subscribe to zones, fetch one image).

Discovery (SOOD, UDP)

- Query: send to multicast `239.255.90.90:9003` and broadcast
  `255.255.255.255:9003`. Payload `"SOOD" 0x02 'Q'` followed by
  properties, each `1 byte name length, name, 2 bytes big-endian value
  length, value` (value length `0xFFFF` = null). Query properties:
  `query_service_id = 00720724-5143-4a9b-abac-0e50cba674bb`, `_tid` =
  random UUID.
- Response: unicast to the sender's UDP port, `"SOOD" 0x02 'R'` with
  properties `service_id`, `unique_id` (the core id), `name`,
  `display_version`, `http_port` (9330), `tcp_port`, `https_port`,
  `_tid`. The Core answered twice: once echoing our `_tid` and once with
  an all-zero `_tid`. Optional `_replyaddr` / `_replyport` override the
  sender address when present.
- The Core also answers the query addressed to it directly, so a manual
  address works without multicast.

Transport (MOO over WebSocket)

- URL `ws://<host>:<http_port>/api`. The reference client sends binary
  frames; the Core's frames arrive as binary too. Both text and binary
  frames must be parsed the same way.
- Message = header lines separated by `\n`, a blank line, then the body.
  First line `MOO/1 <VERB> <name>` where VERB is `REQUEST`, `COMPLETE` or
  `CONTINUE`. For `REQUEST` the name is `<service>/<method>`, for
  example `com.roonlabs.registry:1/info`; for responses it is a status
  word such as `Success`, `Registered`, `Subscribed`, `Changed`,
  `InvalidRequest`. Headers: `Request-Id: <n>` (required),
  `Content-Length` and `Content-Type: application/json` when a body is
  present. A message without a body has no `Content-*` headers and ends
  with the blank line.
- Request ids are per direction: ours count up from 0; the Core's own
  requests to us have their own counter and we answer with the same id.

Registration

1. `REQUEST com.roonlabs.registry:1/info` (no body) →
   `COMPLETE Success {core_id, display_name, display_version}`.
2. `REQUEST com.roonlabs.registry:1/register` with body
   `{extension_id, display_name, display_version, publisher, email,
   required_services: ["com.roonlabs.transport:2"], optional_services: [],
   provided_services: ["com.roonlabs.ping:1"], token?}`.
   - With a valid `token` for this `core_id`: `CONTINUE Registered
     {core_id, display_name, display_version, token, provided_services,
     http_port, extension_host}` arrives within milliseconds.
   - Without a token (first run): nothing arrives until the user enables
     the extension in Roon → Settings → Extensions; then the same
     `Registered` message arrives, carrying the new token to persist.
   - The request stays open (`CONTINUE`); it never completes while the
     connection lives.
3. The Core sends `REQUEST com.roonlabs.ping:1/ping` every few seconds.
   The extension answers `COMPLETE Success` with the Core's request id.
   Any other inbound request is answered `COMPLETE InvalidRequest`.

Zones

- `REQUEST com.roonlabs.transport:2/subscribe_zones {subscription_key: 0}`
  → `CONTINUE Subscribed {zones: [Zone]}`, then `CONTINUE Changed` with
  any of `zones_added: [Zone]`, `zones_changed: [Zone]`,
  `zones_removed: [zone_id]`, `zones_seek_changed: [{zone_id,
  seek_position, queue_time_remaining}]` (about once per second per
  playing zone).
- Zone: `zone_id`, `display_name`, `state` (`playing` | `paused` |
  `loading` | `stopped`), `is_previous_allowed`, `is_next_allowed`,
  `is_pause_allowed`, `is_play_allowed`, `is_seek_allowed`,
  `queue_items_remaining`, `queue_time_remaining`, `settings`,
  `outputs: [{output_id, display_name, volume?, source_controls?}]`,
  `now_playing?: {seek_position, length (s), image_key?,
  one_line.line1, two_line.line1/2, three_line.line1/2/3 (title /
  artist / album), artist_image_keys}`. A stopped zone has no
  `now_playing`. Observed: the zone playing to the speaker is named
  "KEF"; its output lists a source control "KEF LSX II LT".
- `REQUEST com.roonlabs.transport:2/control {zone_or_output_id, control}`
  with control `play` | `pause` | `playpause` | `stop` | `previous` |
  `next` → `COMPLETE Success` (or another status word on failure).
- `REQUEST com.roonlabs.transport:2/seek {zone_or_output_id, how: "absolute",
  seconds}` → `COMPLETE Success`; offered only while `is_seek_allowed`.
- Cover art over HTTP, no MOO needed:
  `http://<host>:<http_port>/api/image/<image_key>?scale=fit&width=300&height=300`
  → `200 image/jpeg` (verified, 24 KB).

## 3. Architecture

A new library target `RoonKit` in `apps/macos/Package.swift`, depending
on `KefKit` for `JSONValue`, `NowPlaying`, `Controls`, `PlaybackState`
and `TransportAvailability`. No UI, fully unit-testable, no third-party
packages. The app target `KefNow` depends on both.

```
apps/macos/Sources/RoonKit/
├── Sood.swift             # SOOD codec (pure) + SoodDiscovery over a BSD UDP socket
├── MooMessage.swift       # MOO framing: encode / parse (pure)
├── MooSocket.swift        # MooSocket protocol + WebSocketMooSocket (URLSessionWebSocketTask)
├── MooConnection.swift    # actor: request ids, response routing, inbound ping
├── RoonModels.swift       # RoonCoreEndpoint, RoonCore, RoonZone (+ parse, merge) → NowPlaying
├── RoonSession.swift      # discover → connect → register → subscribe → events, with reconnect
├── RoonStore.swift        # @MainActor @Observable: connection, zones, selection, controls
└── PlaybackResolver.swift # which source the widget shows, and the merged snapshot
apps/macos/Tests/RoonKitTests/
├── Fixtures/zones-subscribed.json   # captured Subscribed body (KEF zone + a stopped zone)
├── SoodTests.swift, MooMessageTests.swift, RoonZoneTests.swift,
├── RoonSessionTests.swift (FakeMooSocket), PlaybackResolverTests.swift
```

### Components

**Sood** (pure) — `SoodMessage.query(tid:) -> Data`,
`SoodMessage.parse(Data) -> (type, props)?`. **SoodDiscovery** —
`RoonCoreLocator` protocol with `func locate(timeout:) async -> [RoonCoreEndpoint]`;
the default implementation opens one UDP socket (`SO_BROADCAST`, TTL 1),
sends the query to the multicast and broadcast addresses, reads replies
until the timeout (2 s), keeps replies whose `service_id` matches and
dedupes by `unique_id`. `RoonCoreEndpoint { host, httpPort, coreID, name,
version }`. A manual address becomes an endpoint directly
(`host[:port]`, port default 9330, `coreID` learned from `info`).

**MooMessage** (pure) — `enum Verb { request, complete, `continue` }`,
`name: String`, `requestID: Int`, `body: Data?`, `contentType: String?`,
`headers`. `encode() -> Data` reproduces the reference byte layout.
`parse(Data) -> MooMessage?` returns nil on any malformed input (the
connection then closes and reconnects, as the reference does).
`jsonBody: JSONValue?` decodes `application/json`. Convenience: `service`
and `method` for requests.

**MooSocket** — `protocol MooSocket: Sendable { func connect() async throws;
func send(_ data: Data) async throws; func receive() async throws -> Data;
func close() }`. `WebSocketMooSocket` wraps `URLSessionWebSocketTask`
(binary frames out, either kind in). Tests inject `FakeMooSocket`.

**MooConnection** (actor) — owns a socket and a read loop. `request(_
name: String, body: JSONValue?) -> AsyncStream<MooMessage>` assigns the
next id, sends, and yields every response with that id; the stream
finishes on `COMPLETE` or when the connection closes. Inbound `REQUEST
com.roonlabs.ping:1/ping` is answered `COMPLETE Success`; other inbound
requests get `COMPLETE InvalidRequest`. A watchdog closes the socket if
nothing arrives for 45 s (the Core pings every few seconds, so silence
means a dead link). `close()` finishes every open stream.

**RoonModels** — `RoonZone { id, displayName, state: RoonZoneState,
isPlayAllowed, isPauseAllowed, isNextAllowed, isPreviousAllowed,
nowPlaying: RoonNowPlaying? }`, `RoonNowPlaying { title, artist, album,
imageKey, lengthSeconds, seekPositionSeconds }` parsed tolerantly from
`JSONValue` (every field optional). `RoonZoneState` maps `playing` →
`.playing`, `loading` → `.loading`, `paused` → `.paused`, `stopped` →
`.stopped`, else `.unknown(raw)`. `RoonZoneList.apply(changed:
JSONValue)` merges `zones_added`, `zones_changed`, `zones_removed` and
`zones_seek_changed` into `[String: RoonZone]`.
`RoonZone.nowPlaying(imageBase: URL) -> NowPlaying`: title/artist/album
from `three_line`, `coverURL` from `image_key` at 300×300,
`durationMs = length × 1000`, `state` (`loading` counts as playing),
`serviceName = "Roon"`, `serviceID = "roon"`, `controls = Controls(pause:
isPauseAllowed || isPlayAllowed, next: isNextAllowed, previous:
isPreviousAllowed)`. Elapsed is `seekPositionSeconds × 1000`.

**RoonSession** — `events(config:) -> AsyncStream<RoonEvent>` with
`RoonEvent = .searching | .connecting(host) | .awaitingApproval(coreName)
| .registered(core, token) | .zones([RoonZone]) | .zonesChanged(JSONValue)
| .disconnected(reason)`. Loop:

1. Endpoint: the manual address if set, otherwise `locate()`; while
   nothing answers, emit `.searching`, wait 10 s, retry.
2. `.connecting(host)`; open the socket; `info` → core id and name.
3. `register` with the stored token for that core id (via
   `RoonTokenStore` protocol: `token(for coreID)`, `save(token, for
   coreID)`; the app backs it with `UserDefaults`). If no `Registered`
   arrives within 1.5 s, emit `.awaitingApproval(coreName)` (a valid
   token answers in milliseconds, so the delay avoids a flicker). On
   `Registered`: save the token, emit `.registered`.
4. `subscribe_zones` → `.zones` on `Subscribed`, `.zonesChanged` on every
   `Changed`.
5. Any socket error, parse failure or close → `.disconnected(reason)`,
   backoff 1, 2, 4, 8, 15 s (the `EventLoop` pattern), back to step 1
   (re-discover unless a manual address is set).

`control(zoneID, command)` sends `transport:2/control` on the live
connection and returns the status word; it throws when not connected.

**RoonStore** (`@MainActor @Observable`) — public state: `connection`
(`.off`, `.searching`, `.connecting(String)`, `.awaitingApproval(String)`,
`.connected(String)`, `.reconnecting(String)`), `zones: [RoonZone]`
(sorted by name), `selectedZoneID: String?`, `selectedZone: RoonZone?`
(nil when the id is not in `zones` or not connected), `imageBaseURL`,
`lastError`. `start(manualAddress:)` / `stop()` run the session task.
`playPause()`, `next()`, `previous()` send `playpause` / `next` /
`previous` for the selected zone. Tokens are persisted per core id.

**PlaybackResolver** (pure) — decides what the widget shows:

```
func resolve(kef: KefPlaybackInput, roon: RoonZone?) -> PlaybackSource   // .kef | .roon
```

Roon wins when a selected zone is available, except: the speaker is on a
physical input (`nowPlaying.isPhysicalInput`), or the Roon zone is paused
or stopped while the speaker reports `playing` (something else is
playing on the speaker, for example Spotify Connect). Standby is handled
before this by the existing view logic. The resolver also builds
`PlaybackSnapshot { source, nowPlaying, elapsedMs, headline, sourceLine,
transport }`: for Roon, `headline` is the track title (falling back to
"Nothing playing"), `sourceLine` is `"Roon · <zone name>"`, `transport`
comes from the zone flags with no hint; for KEF, the fields are today's
`SpeakerStore` values unchanged.

### App changes (`Sources/KefNow`)

- `AppModel`: `roon = RoonStore(tokens: UserDefaultsTokenStore())`,
  persisted `roonZoneID` (`roonZoneID`), `roonCoreAddress`
  (`roonCoreAddress`), tokens under `roonTokens` (`[coreID: token]`).
  `isSettingsVisible` set by `RootView`. The Roon session runs while a
  zone is selected **or** Settings is open (so the dropdown can fill and
  the pairing prompt can be shown); it stops when Settings closes with
  "Off" selected. `playback: PlaybackSnapshot` computed from `store` and
  `roon` via `PlaybackResolver`; `playPause()`, `next()`, `previous()`
  dispatch to `roon` or `store` by `playback.source`. `reset()` also
  clears the Roon keys.
- `SettingsView`: new section "Roon" between Speaker and Volume:
  `Picker("Zone")` with "Off" plus one row per zone (a saved zone that is
  not currently listed shows as "<id> (unavailable)" so the selection
  stays visible); a status caption under it ("Searching for a Roon
  Core…", "Approve KEF Now in Roon: Settings → Extensions", "Connected to
  <core>", "Reconnecting: <reason>"); a "Core address (optional)" text
  field for `host[:port]`, empty = automatic discovery.
- `NowPlayingView`, `TransportView`, `StatusItemController.renderIcon`
  read `model.playback` instead of the store's now-playing fields; the
  loading placeholder and physical-input artwork keep using the store.
  Transport buttons call the `AppModel` dispatchers. `HeaderView`,
  `VolumeView`, `SourcesView` are unchanged.
- Extension identity: `extension_id = com.fvoska.kefnow`, `display_name =
  KEF Now`, `display_version` from `CFBundleShortVersionString`,
  `publisher = Filip Voska`, `email = noreply@local` (a required string
  that Roon does not display).
- `Info.plist`: unchanged. UDP multicast and the WebSocket are covered by
  the existing `NSLocalNetworkUsageDescription` and
  `NSAllowsLocalNetworking`.

## 4. Data flow

```
Settings opened, or roonZoneID saved
  → RoonStore.start → RoonSession: SOOD query → ws://core:9330/api
  → info → register(token?) ── first run: user enables "KEF Now" in Roon ──▶ Registered (token saved)
  → subscribe_zones → Subscribed {zones} → RoonStore.zones (dropdown fills)
  → Changed {zones_changed | zones_seek_changed} → RoonStore.zones / seek

widget render → PlaybackResolver.resolve(kef: store, roon: roon.selectedZone)
  → .roon → title/artist/album/cover/progress/transport from the zone
  → .kef  → today's SpeakerStore fields

play/pause click → AppModel.playPause → source .roon ? roon.playPause() : store.playPause()
volume drag / mute / power / input → SpeakerStore (always KEF)
```

## 5. Error handling

- No Core answers discovery: status "Searching for a Roon Core…", retry
  every 10 s, manual address field always available. KEF metadata is
  shown meanwhile.
- Extension not yet enabled: status "Approve KEF Now in Roon: Settings →
  Extensions"; the register request stays open, no timeout. KEF metadata
  meanwhile.
- Token rejected (extension removed in Roon): the register request stays
  unanswered, so after 1.5 s the status shows the approval prompt; a
  fresh token is saved when the user re-enables it.
- Connection lost: `.reconnecting(reason)`, `selectedZone` becomes nil,
  the widget falls back to KEF at once; reconnect with backoff. No modal
  dialogs.
- Zone removed (grouped into another zone, Core restarted): the id is not
  in `zones` → KEF fallback; the dropdown shows the saved selection as
  unavailable until it reappears.
- `control` failure: `RoonStore.lastError = "Roon <command> failed: <status>"`,
  shown in the widget's existing error line.
- Malformed MOO frame: parse returns nil, the connection closes and the
  reconnect path runs (the reference client does the same).
- Cover art fetch failure: the existing placeholder icon.

## 6. Testing

- `swift test` in `apps/macos/`:
  - `SoodTests`: query bytes match the reference layout; the captured
    response bytes decode to the observed properties; truncated input
    returns nil.
  - `MooMessageTests`: `encode` reproduces the reference layout with and
    without a body; `parse` handles COMPLETE/CONTINUE/REQUEST, JSON and
    empty bodies, header order, and returns nil for a missing
    `Request-Id`, a `Content-Type` without `Content-Length`, or a body
    length mismatch.
  - `RoonZoneTests`: the captured fixture parses (KEF zone paused at 39 s
    of 186 s, title "Cat", artist "C418", album "Minecraft Volume
    Alpha", image key present; "Dining Room" stopped with no
    now-playing); `apply(changed:)` handles added, changed, removed and
    seek updates; `nowPlaying(imageBase:)` produces the expected
    `NowPlaying` and cover URL.
  - `RoonSessionTests` with `FakeMooSocket` scripted from the spike's
    transcript: token path emits `.registered` then `.zones`; no-token
    path emits `.awaitingApproval` first; an inbound ping is answered
    with `COMPLETE Success` and the same id; `control` sends
    `{zone_or_output_id, control: "playpause"}`; a closed socket emits
    `.disconnected` and reconnects.
  - `PlaybackResolverTests`: the source rules in section 3 and the
    Roon snapshot fields.
- Manual acceptance against the Core and the speaker:
  1. Open Settings → Roon; "KEF Now" appears in Roon → Settings →
     Extensions; enable it; the Zone dropdown lists the zones.
  2. Pick "KEF"; the widget shows Roon's title/artist/album/cover and
     progress; pause and resume from the widget work over AirPlay (the
     KEF path cannot resume); next/previous skip tracks.
  3. Set "Off"; the widget returns to the KEF fields.
  4. Stop the Core (or pull the cable): the widget falls back within the
     watchdog window and returns when the Core is back.
  5. Volume slider, mute, power and inputs behave exactly as before in
     every state.

## 7. Persistence

`UserDefaults` (`com.fvoska.kefnow`): `roonZoneID` (string), `roonCoreAddress`
(string, optional), `roonTokens` (`[String: String]`, core id → token).
Reset clears all three. The token is the same secret the Roon reference
client stores in a plain `config.json`; `UserDefaults` matches that level.

## 8. Assumptions to confirm

1. A single dropdown ("Off" + zones) is enough; there is no separate
   "enable Roon" switch. Opening Settings is what starts discovery and
   the pairing prompt.
2. Roon is the primary source only for the network input; a physical
   input (Bluetooth, optical, HDMI, USB) always shows the KEF view.
3. When the Roon zone is paused or stopped but the speaker reports
   something playing, the speaker view wins (covers Spotify Connect or
   another AirPlay sender).
4. The Roon source line reads "Roon · <zone name>".
5. No Roon volume control, even though the KEF zone exposes a 0–100
   volume: the KEF API stays the single volume path, as requested.
