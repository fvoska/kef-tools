# Roon Zone Metadata Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** KEF Now registers as a Roon extension, lets the user pick a Roon zone in Settings, and shows that zone's metadata and transport in the widget, falling back to the KEF API whenever the zone is off or unavailable. Volume, mute, power and inputs stay on the KEF API.

**Architecture:** A new UI-free `RoonKit` library (SOOD discovery, MOO framing over `URLSessionWebSocketTask`, a `MooConnection` actor, a `RoonSession` reconnect loop, an observable `RoonStore`, and a pure `PlaybackResolver`) next to `KefKit`. The app's `AppModel` owns a `RoonStore`, computes a `PlaybackSnapshot` from both stores, and the now-playing and transport views read that snapshot.

**Tech Stack:** Swift 5 language mode on the Swift 6.3 toolchain, SwiftPM, SwiftUI + Observation, `URLSessionWebSocketTask`, BSD UDP sockets (`Darwin`), XCTest. No third-party packages.

**Spec:** `docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`

## Global Constraints

- Deployment target macOS 14; `swift-tools-version: 5.10`; no third-party dependencies.
- New targets: library `RoonKit` (depends on `KefKit`), test target `RoonKitTests` (fixtures copied like `KefKitTests`).
- MOO wire format exactly as section 2 of the spec: `MOO/1 <VERB> <name>\nRequest-Id: <n>\n[Content-Length: <n>\nContent-Type: application/json\n]\n<body>`. Binary WebSocket frames out; text or binary in.
- SOOD: multicast `239.255.90.90:9003` and broadcast `255.255.255.255:9003`; service id `00720724-5143-4a9b-abac-0e50cba674bb`; discovery timeout 2 s; retry every 10 s while searching.
- Extension identity: `extension_id com.fvoska.kefnow`, `display_name KEF Now`, `publisher Filip Voska`, `email noreply@local`, `required_services ["com.roonlabs.transport:2"]`, `provided_services ["com.roonlabs.ping:1"]`.
- Approval grace 1.5 s before showing "awaiting approval"; watchdog 45 s without any frame closes the socket; reconnect backoff 1, 2, 4, 8, 15 s.
- Cover URL: `<http base>/api/image/<image_key>?scale=fit&width=300&height=300`.
- Every JSON field from the Core is optional; parsing never throws on missing fields.
- `UserDefaults` keys: `roonZoneID`, `roonCoreAddress`, `roonTokens`.
- Do not commit: the working tree already holds the owner's uncommitted input-switch cooldown change; the owner commits.
- Run all commands from `apps/macos/`.

---

### Task 1: `RoonKit` target and MOO framing

**Files:**
- Modify: `apps/macos/Package.swift`
- Create: `apps/macos/Sources/RoonKit/MooMessage.swift`
- Create: `apps/macos/Tests/RoonKitTests/MooMessageTests.swift`

**Interfaces:**
- Produces: `public struct MooMessage: Equatable, Sendable` with `enum Verb: String { request = "REQUEST", complete = "COMPLETE", continue = "CONTINUE" }`, `verb`, `name: String`, `requestID: Int`, `contentType: String?`, `body: Data?`, `headers: [String: String]`; `static func request(_ name: String, id: Int, json: JSONValue? = nil) -> MooMessage`; `static func complete(_ name: String, id: Int, json: JSONValue? = nil) -> MooMessage`; `var service: String?`, `var method: String?` (request name split at the first `/`); `var jsonBody: JSONValue?`; `func encode() -> Data`; `static func parse(_ data: Data) -> MooMessage?`.

- [ ] **Step 1: Add the targets**

```swift
products: [
    .library(name: "KefKit", targets: ["KefKit"]),
    .library(name: "RoonKit", targets: ["RoonKit"]),
    .executable(name: "KefNow", targets: ["KefNow"]),
],
targets: [
    .target(name: "KefKit"),
    .target(name: "RoonKit", dependencies: ["KefKit"]),
    .executableTarget(name: "KefNow", dependencies: ["KefKit", "RoonKit"]),
    .testTarget(name: "KefKitTests", dependencies: ["KefKit"], resources: [.copy("Fixtures")]),
    .testTarget(name: "RoonKitTests", dependencies: ["RoonKit"], resources: [.copy("Fixtures")]),
]
```

- [ ] **Step 2: Write the failing tests**

Tests: `testEncodeRequestWithoutBody` (bytes equal `"MOO/1 REQUEST com.roonlabs.registry:1/info\nRequest-Id: 0\n\n"`), `testEncodeRequestWithJSONBody` (headers include `Content-Length: <utf8 count>` then `Content-Type: application/json`, body follows the blank line), `testParseCompleteWithJSON` (the spike's `COMPLETE Success` info reply → verb, name, id 0, `jsonBody["core_id"]`), `testParseContinueRegistered`, `testParseInboundPingRequest` (`service == "com.roonlabs.ping:1"`, `method == "ping"`, no body), `testParseRejectsMissingRequestID`, `testParseRejectsContentTypeWithoutLength`, `testParseRejectsShortBody`, `testEncodeParseRoundTrip`.

- [ ] **Step 3: Run tests to verify they fail** — `swift test --filter MooMessageTests` fails to compile (`MooMessage` undefined).

- [ ] **Step 4: Implement `MooMessage`** — encode per the format above; parse by locating the first `\n\n`, splitting header lines, matching `^MOO/\d+ ([A-Z]+) (.*)$`, reading `Request-Id`, `Content-Length`, `Content-Type`, then validating body length exactly as the reference client does (nil on any mismatch).

- [ ] **Step 5: Run tests** — `swift test --filter MooMessageTests` passes.

### Task 2: SOOD codec and locator

**Files:**
- Create: `apps/macos/Sources/RoonKit/Sood.swift`
- Create: `apps/macos/Tests/RoonKitTests/SoodTests.swift`

**Interfaces:**
- Produces: `public enum Sood { static let port: UInt16 = 9003; static let multicastGroup = "239.255.90.90"; static let roonServiceID; struct Message: Equatable { var type: Character; var props: [String: String?] }; static func query(tid: String) -> Data; static func parse(_ data: Data) -> Message? }`.
- Produces: `public struct RoonCoreEndpoint: Hashable, Sendable { var host: String; var httpPort: Int; var coreID: String?; var name: String?; var version: String?; init(host:httpPort:coreID:name:version:); static func manual(_ address: String) -> RoonCoreEndpoint? /* "host" or "host:port", default 9330 */; static func from(message: Sood.Message, sender: String) -> RoonCoreEndpoint?; var webSocketURL: URL; var httpBase: URL }`.
- Produces: `public protocol RoonCoreLocator: Sendable { func locate(timeout: Duration) async -> [RoonCoreEndpoint] }` and `public struct SoodLocator: RoonCoreLocator` (BSD UDP socket, `SO_BROADCAST`, `IP_MULTICAST_TTL` 1, `SO_RCVTIMEO` 200 ms slices until the deadline, dedupe by `unique_id`, keep only `service_id == roonServiceID`, honour `_replyaddr`).

- [ ] **Step 1: Write the failing tests** — `testQueryBytes` (starts with `SOOD\u{02}Q`, contains the `query_service_id` property with a 2-byte big-endian length, and `_tid`), `testParseObservedResponse` (bytes built from the observed properties `name=nucbuntu`, `http_port=9330`, `unique_id=…`, `service_id=…` → props equal), `testParseNullValue` (length `0xFFFF` → `nil` value), `testParseRejectsTruncated`, `testManualEndpointParsing` (`"192.168.1.41"` → port 9330; `"core.local:9331"` → 9331; `""` → nil), `testEndpointFromMessage` (uses `_replyaddr` when present, `http_port` parsed, `coreID = unique_id`), `testURLs` (`ws://192.168.1.41:9330/api`, `http://192.168.1.41:9330`).

- [ ] **Step 2: Run tests to verify they fail.**

- [ ] **Step 3: Implement `Sood`, `RoonCoreEndpoint`, `SoodLocator`** (the socket work runs in `Task.detached(priority: .utility)`; the query is sent to both addresses; replies are read until `timeout`).

- [ ] **Step 4: Run tests to verify they pass.**

### Task 3: Zone models, merge, and `NowPlaying` mapping

**Files:**
- Create: `apps/macos/Sources/RoonKit/RoonModels.swift`
- Create: `apps/macos/Tests/RoonKitTests/Fixtures/zones-subscribed.json` (the captured `Subscribed` body trimmed to the "KEF" zone and the stopped "Dining Room" zone)
- Create: `apps/macos/Tests/RoonKitTests/Fixtures.swift` (`fixture(_:)` like `KefKitTests`)
- Create: `apps/macos/Tests/RoonKitTests/RoonZoneTests.swift`

**Interfaces:**
- Produces: `public enum RoonZoneState: Equatable, Sendable { playing, paused, loading, stopped, unknown(String); init(raw: String?) }`; `public struct RoonNowPlaying: Equatable, Sendable { title, artist, album: String?; imageKey: String?; lengthSeconds: Int?; seekPositionSeconds: Int? }`; `public struct RoonZone: Equatable, Sendable, Identifiable { id, displayName, state, isPlayAllowed, isPauseAllowed, isNextAllowed, isPreviousAllowed, nowPlaying: RoonNowPlaying?; init?(json: JSONValue); func nowPlaying(imageBase: URL?) -> NowPlaying; var elapsedMs: Int; var isActive: Bool /* playing or loading */ }`; `public struct RoonZoneList: Equatable, Sendable { var byID: [String: RoonZone]; init(); init(subscribed: JSONValue); mutating func apply(changed: JSONValue); var sorted: [RoonZone] }`; `public struct RoonCore: Equatable, Sendable { id, name, version: String; httpBase: URL }` with `func imageURL(key: String) -> URL`.

- [ ] **Step 1: Write the failing tests** — `testParsesSubscribedFixture` (two zones; KEF: paused, next/previous/play allowed, pause not allowed, title "Cat", artist "C418", album "Minecraft Volume Alpha", `imageKey`, length 186, seek 39; Dining Room: stopped, no now-playing), `testNowPlayingMapping` (state `.paused`, `durationMs 186000`, `elapsedMs 39000`, `serviceName "Roon"`, `serviceID "roon"`, `controls == Controls(pause: true, next: true, previous: true)`, cover URL exact), `testLoadingCountsAsPlaying`, `testApplyChangedReplacesZone`, `testApplyAddedAndRemoved`, `testApplySeekOnlyUpdatesPosition`, `testUnknownStateKeepsRaw`, `testZoneWithoutIDIsRejected`.

- [ ] **Step 2: Run tests to verify they fail.**

- [ ] **Step 3: Implement the models.**

- [ ] **Step 4: Run tests to verify they pass.**

### Task 4: `MooSocket` and the `MooConnection` actor

**Files:**
- Create: `apps/macos/Sources/RoonKit/MooSocket.swift`
- Create: `apps/macos/Sources/RoonKit/MooConnection.swift`
- Create: `apps/macos/Tests/RoonKitTests/FakeMooSocket.swift`
- Create: `apps/macos/Tests/RoonKitTests/MooConnectionTests.swift`

**Interfaces:**
- Produces: `public protocol MooSocket: Sendable { func connect() async throws; func send(_ data: Data) async throws; func receive() async throws -> Data; func close() }`; `public typealias MooSocketFactory = @Sendable (URL) -> MooSocket`; `public final class WebSocketMooSocket: MooSocket` (`connect()` resumes the task and awaits a ping; `receive()` maps `.string` and `.data` to `Data`; `close()` cancels with `.goingAway`); `public enum MooError: Error, Equatable { closed(String), timeout, notConnected, sendFailed(String) }`.
- Produces: `public actor MooConnection { init(socket: MooSocket, watchdog: Duration = .seconds(45)); func start() async throws /* connect + read loop */; func request(_ name: String, json: JSONValue? = nil) -> AsyncStream<MooMessage>; func close(reason: String = "closed"); var isOpen: Bool; var closeReason: String? }`. Inbound `com.roonlabs.ping:1/ping` → `COMPLETE Success` with the same id; other inbound requests → `COMPLETE InvalidRequest {"error": …}`. A response whose id is unknown is ignored. Every frame resets the watchdog; the watchdog calls `close(reason: "no frames for 45 s")`.
- Test double: `final class FakeMooSocket: MooSocket, @unchecked Sendable` with `var responder: (MooMessage) -> [MooMessage]` (replies for each sent request, echoing the request id), `func push(_ message: MooMessage)` (unsolicited inbound frame), `private(set) var sent: [MooMessage]`, `func failNextConnect()`, `close()` finishes the inbound stream so `receive()` throws `MooError.closed`.

- [ ] **Step 1: Write the failing tests** — `testRequestIDsIncrement`, `testResponseRoutedToRequestStreamAndCompletes` (COMPLETE finishes the stream), `testContinueKeepsStreamOpen`, `testInboundPingAnswered` (sent frames contain `COMPLETE Success` with the Core's id), `testUnknownInboundRequestGetsInvalidRequest`, `testSocketCloseFinishesOpenStreams`, `testWatchdogClosesSilentSocket` (watchdog 50 ms, nothing pushed → `isOpen == false` within 1 s).

- [ ] **Step 2: Run tests to verify they fail.**

- [ ] **Step 3: Implement `MooSocket.swift` and `MooConnection.swift`.**

- [ ] **Step 4: Run tests to verify they pass.**

### Task 5: `RoonSession` reconnect loop and token store

**Files:**
- Create: `apps/macos/Sources/RoonKit/RoonSession.swift`
- Create: `apps/macos/Tests/RoonKitTests/RoonSessionTests.swift`

**Interfaces:**
- Produces: `public struct RoonExtensionInfo: Sendable { extensionID, displayName, displayVersion, publisher, email: String; static func kefNow(version: String) -> RoonExtensionInfo }`; `public protocol RoonTokenStore: Sendable { func token(forCore id: String) -> String?; func save(token: String, forCore id: String) }`; `public final class UserDefaultsRoonTokenStore: RoonTokenStore` (`init(defaults: UserDefaults = .standard, key: String = "roonTokens")`); `public final class InMemoryRoonTokenStore` (tests).
- Produces: `public enum RoonEvent: Equatable, Sendable { searching, connecting(String), awaitingApproval(String), registered(RoonCore), zones(RoonZoneList), zonesChanged(JSONValue), disconnected(String) }`.
- Produces: `public actor RoonSession { init(extension: RoonExtensionInfo, tokens: RoonTokenStore, locator: RoonCoreLocator = SoodLocator(), socketFactory: MooSocketFactory = { WebSocketMooSocket(url: $0) }, approvalGrace: Duration = .seconds(1.5), discoveryRetry: Duration = .seconds(10), sleep: @Sendable (Duration) async -> Void = { try? await Task.sleep(for: $0) }); nonisolated func events(manualAddress: String?) -> AsyncStream<RoonEvent>; func control(zoneID: String, command: String) async throws /* throws RoonError.notConnected or RoonError.rejected(status) */ }`.
- Loop per spec section 3: endpoint (manual or `locate(timeout: .seconds(2))`, `.searching` + retry while empty) → `.connecting(host)` → `info` → `register` (token for `core_id`; `.awaitingApproval(name)` after the grace unless `Registered` came first) → save token, `.registered(core)` → `subscribe_zones {subscription_key: 0}` → `.zones` on `Subscribed`, `.zonesChanged` on `Changed` → on stream end `.disconnected(reason)`, backoff 1, 2, 4, 8, 15 s, loop. A message other than `Registered` on the register stream after registration closes the connection.

- [ ] **Step 1: Write the failing tests** (scripted `FakeMooSocket` replies from the spike transcript; `sleep` records durations and returns at once; a fake locator returns the endpoint) — `testTokenPathRegistersAndSubscribes` (events: connecting, registered(core "nucbuntu"), zones with the fixture; the register body carries the saved token and the extension fields; the token from `Registered` is saved), `testNoTokenEmitsAwaitingApprovalThenRegistered` (responder delays `Registered` until a pushed message; grace 1 ms), `testChangedEmitsZonesChanged`, `testControlSendsBodyAndSucceeds` (`{"zone_or_output_id": id, "control": "playpause"}`), `testControlRejectedThrows`, `testControlWithoutConnectionThrows`, `testCloseEmitsDisconnectedAndReconnects` (second `connect()` happens; recorded sleeps start `1s`), `testNoCoreFoundEmitsSearchingAndRetries`, `testManualAddressSkipsLocator`.

- [ ] **Step 2: Run tests to verify they fail.**

- [ ] **Step 3: Implement `RoonSession.swift` and the token stores.**

- [ ] **Step 4: Run tests to verify they pass.**

### Task 6: `RoonStore`

**Files:**
- Create: `apps/macos/Sources/RoonKit/RoonStore.swift`
- Create: `apps/macos/Tests/RoonKitTests/RoonStoreTests.swift`

**Interfaces:**
- Produces: `@MainActor @Observable public final class RoonStore { enum Connection: Equatable { off, searching, connecting(String), awaitingApproval(String), connected(String), reconnecting(String) }; private(set) var connection; private(set) var zones: [RoonZone] /* sorted by name */; var selectedZoneID: String?; private(set) var core: RoonCore?; private(set) var lastError: String?; var selectedZone: RoonZone? /* nil unless connected and listed */; var isActive: Bool; init(session: RoonSession); func start(manualAddress: String?); func stop(); func playPause() async; func next() async; func previous() async }`. Controls send `playpause`, `next`, `previous`; a thrown error sets `lastError = "Roon <command> failed: <reason>"`.

- [ ] **Step 1: Write the failing tests** — `testEventsDriveState` (`.registered` → `.connected(name)` and `core` set, `.zones` fills and sorts `zones`, `.disconnected` → `.reconnecting` and `selectedZone == nil`), `testSelectedZoneRequiresConnectionAndPresence`, `testStopResetsToOff`, `testPlayPauseSendsControl` (through a `FakeMooSocket`-backed session), `testControlFailureSetsLastError`.

- [ ] **Step 2: Run tests to verify they fail.**

- [ ] **Step 3: Implement `RoonStore.swift`.**

- [ ] **Step 4: Run tests to verify they pass.**

### Task 7: `PlaybackResolver`

**Files:**
- Create: `apps/macos/Sources/RoonKit/PlaybackResolver.swift`
- Create: `apps/macos/Tests/RoonKitTests/PlaybackResolverTests.swift`

**Interfaces:**
- Produces: `public enum PlaybackSource: Equatable, Sendable { kef, roon }`; `public struct KefPlayback: Equatable, Sendable { nowPlaying: NowPlaying; elapsedMs: Int; headline: String; sourceLine: String }`; `public struct PlaybackSnapshot: Equatable, Sendable { source; nowPlaying: NowPlaying; elapsedMs: Int; headline: String; sourceLine: String; transport: TransportAvailability }`; `public enum PlaybackResolver { static func source(kef: NowPlaying, roon: RoonZone?) -> PlaybackSource; static func snapshot(kef: KefPlayback, roon: RoonZone?, core: RoonCore?) -> PlaybackSnapshot }`.
- Rules: `roon == nil` → kef; `kef.isPhysicalInput` → kef; roon not active (paused/stopped/unknown) and `kef.state == .playing` → kef; else roon. Roon snapshot: `headline = title ?? "Nothing playing"`, `sourceLine = "Roon · <zone name>"`, transport from the zone flags, no hint.

- [ ] **Step 1: Write the failing tests** — one per rule plus `testRoonSnapshotFields` and `testKefSnapshotPassesThrough`.

- [ ] **Step 2: Run tests to verify they fail.**

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run the whole suite** — `swift test` passes.

### Task 8: App integration, README, manual check

**Files:**
- Modify: `apps/macos/Sources/KefNow/AppModel.swift` (Roon store, persisted `roonZoneID` / `roonCoreAddress`, `isSettingsVisible`, `playback`, `playPause()/next()/previous()` dispatch, reset)
- Modify: `apps/macos/Sources/KefNow/RootView.swift` (pass `model` to the player views; mirror `showSettings` into `model.isSettingsVisible`)
- Modify: `apps/macos/Sources/KefNow/NowPlayingView.swift` (read `playback` for headline, artist, album, cover, source line, progress)
- Modify: `apps/macos/Sources/KefNow/TransportView.swift` (read `playback.transport`, call the model dispatchers)
- Modify: `apps/macos/Sources/KefNow/SettingsView.swift` (new "Roon" section: zone picker, status caption, core address field)
- Modify: `apps/macos/Sources/KefNow/StatusItemController.swift` (`renderIcon` uses `model.playback`)
- Modify: `apps/macos/README.md` (Roon section: pairing steps, fallback rules, keys)

- [ ] **Step 1: `AppModel`** — `let roon: RoonStore` built from `RoonSession(extension: .kefNow(version: bundle version), tokens: UserDefaultsRoonTokenStore())`; `var roonZoneID: String?` and `var roonCoreAddress: String?` persisted in `didSet`; `var isSettingsVisible = false { didSet { updateRoonActivity() } }`; `func updateRoonActivity()` starts the store when `roonZoneID != nil || isSettingsVisible` and stops it otherwise; changing `roonCoreAddress` restarts an active store; `var playback: PlaybackSnapshot?` from `PlaybackResolver.snapshot(kef: KefPlayback(store…), roon: roon.selectedZone, core: roon.core)`; `func playPause() async`, `next()`, `previous()` dispatch on `playback?.source`; `reset()` clears the three keys and stops the store.
- [ ] **Step 2: Views** — as listed above; the loading placeholder and physical-input artwork keep reading the store; the widget error line shows `store.lastError ?? model.roon.lastError`.
- [ ] **Step 3: Settings** — `Picker("Zone", selection: $model.roonZoneID)` with `Text("Off").tag(String?.none)`, one `Text(zone.displayName).tag(Optional(zone.id))` per zone, and an "(unavailable)" row for a saved id that is not listed; status caption from `model.roon.connection`; `TextField("Core address (optional)")` committed on submit into `model.roonCoreAddress`.
- [ ] **Step 4: Build and test** — `swift build` and `swift test` pass; `./scripts/bundle.sh` succeeds.
- [ ] **Step 5: Manual check against the Core** — run the app, open Settings, enable "KEF Now" in Roon → Settings → Extensions, pick the "KEF" zone, confirm metadata and transport; record the result in `apps/macos/README.md`.
