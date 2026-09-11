# KEF Now Menu Bar App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A macOS menu bar app ("KEF Now") that shows what the KEF LSX II LT is playing, offers play/pause/previous/next and a volume slider with mute, all through the speaker's local HTTP API, kept in sync via the speaker's event queue.

**Architecture:** A Swift Package at `apps/macos/` with a UI-free `KefKit` library (HTTP client, tolerant JSON models, long-poll event loop, observable `SpeakerStore` with write coalescing and echo suppression) and a SwiftUI `KefNow` executable using `MenuBarExtra`. A shell script wraps the release binary into a `.app` bundle with an `Info.plist`. Unit tests run with `swift test` against JSON fixtures captured from the real speaker.

**Tech Stack:** Swift 5 language mode on the Swift 6.3 toolchain (Xcode 26.6), SwiftPM, SwiftUI + Observation (`@Observable`), `URLSession` async/await, XCTest. No third-party packages.

**Spec:** `docs/superpowers/specs/2026-09-11-kef-now-menubar-design.md`

## Global Constraints

- Deployment target macOS 14 (`platforms: [.macOS(.v14)]`); `swift-tools-version: 5.10` so the package stays in Swift 5 language mode.
- No third-party dependencies.
- Speaker API over plain `http://<host>:80`. Host stored in `UserDefaults` key `kefHost`; absent means first run and the setup screen is shown. No default address.
- Discovery: Bonjour `_airplay._tcp` with TXT records, keep `manufacturer=KEF`, resolve to IPv4, confirm over HTTP (`settings:/deviceName`, `settings:/kef/host/modelName`). Manual IP entry is always available. `Info.plist` carries `NSBonjourServices` = `_airplay._tcp`.
- Transport rule: explicit `controls` win; AirPlay without controls → pause only while playing, everything disabled when paused with hint "Paused. Resume from the AirPlay source."; no controls otherwise → all disabled.
- Every JSON field from the speaker is optional; parsing never throws on missing fields.
- Volume writes: clamp to `0...maxVolume`, coalesce to at most one write per 100 ms (last value wins).
- Echo suppression entries expire after 2 s.
- Reconnect backoff: 1, 2, 4, 8, then 15 s, reset on success.
- Names: product/app "KEF Now", executable target `KefNow`, library `KefKit`, test target `KefKitTests`, bundle id `com.fvoska.kefnow`.
- Two writes are still unverified on the speaker and must be tried with the user present (Task 9): mute (`settings:/mediaPlayer/mute`) and transport (`player:player/control`, role `activate`).
- Commit after every task with the messages given. Run all commands from `apps/macos/` unless stated otherwise.

---

### Task 1: Package scaffold, fixtures, and `JSONValue`

**Files:**
- Create: `apps/macos/Package.swift`
- Create: `apps/macos/Sources/KefKit/JSONValue.swift`
- Create: `apps/macos/Sources/KefNow/main.swift` (placeholder, replaced in Task 6)
- Create: `apps/macos/Tests/KefKitTests/Fixtures/player-data-airplay.json`
- Create: `apps/macos/Tests/KefKitTests/Fixtures/player-data-googlecast.json`
- Create: `apps/macos/Tests/KefKitTests/Fixtures/volume.json`
- Create: `apps/macos/Tests/KefKitTests/Fixtures/mute.json`
- Create: `apps/macos/Tests/KefKitTests/Fixtures/poll-events.json`
- Create: `apps/macos/Tests/KefKitTests/Fixtures.swift`
- Create: `apps/macos/Tests/KefKitTests/JSONValueTests.swift`
- Modify: `.gitignore` (repo root)

**Interfaces:**
- Produces: `public enum JSONValue` with cases `.null, .bool(Bool), .number(Double), .string(String), .array([JSONValue]), .object([String: JSONValue])`; `Codable`, `Equatable`, `Sendable`; `subscript(key: String) -> JSONValue`, `subscript(index: Int) -> JSONValue` (both return `.null` when absent); `stringValue: String?`, `intValue: Int?`, `boolValue: Bool?`, `doubleValue: Double?`, `isNull: Bool`; `static func parse(_ data: Data) throws -> JSONValue`; `func encoded() throws -> Data`; envelope builders `static func i32(_ v: Int) -> JSONValue`, `static func boolEnvelope(_ b: Bool) -> JSONValue`, `static func control(_ command: String) -> JSONValue`.
- Produces: `func fixture(_ name: String) throws -> Data` in the test target.

- [ ] **Step 1: Create the package manifest and placeholders**

`apps/macos/Package.swift`:

```swift
// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "KefNow",
    platforms: [.macOS(.v14)],
    products: [
        .library(name: "KefKit", targets: ["KefKit"]),
        .executable(name: "KefNow", targets: ["KefNow"]),
    ],
    targets: [
        .target(name: "KefKit"),
        .executableTarget(name: "KefNow", dependencies: ["KefKit"]),
        .testTarget(
            name: "KefKitTests",
            dependencies: ["KefKit"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
```

`apps/macos/Sources/KefNow/main.swift` (placeholder so the package builds):

```swift
print("KEF Now placeholder")
```

Append to the repo-root `.gitignore`:

```
# Swift package build output for apps/macos
apps/macos/.build/
apps/macos/build/
```

- [ ] **Step 2: Add fixtures captured from the speaker (firmware 2.1.86)**

`Tests/KefKitTests/Fixtures/player-data-airplay.json`:

```json
[{"status":{"duration":219000},"state":"playing","trackRoles":{"title":"Dr. Music","mediaData":{"activeResource":{"quality":{"airplayBadging":""},"bitsPerSample":32,"sampleFrequency":44100,"duration":219000,"nrAudioChannels":2},"metaData":{"album":"Extraterrestrial Live","artist":"Blue Öyster Cult"},"resources":[{"quality":{"airplayBadging":""},"bitsPerSample":32,"sampleFrequency":44100,"duration":219000,"nrAudioChannels":2}]},"icon":"http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e"},"mediaRoles":{"title":"AirPlay","mediaData":{"metaData":{"live":true,"serviceID":"airplay","playLogicPath":"airplay:playlogic"},"resources":[{"bitsPerSample":32,"mimeType":"audio/unknown","sampleFrequency":44100,"uri":"airplay://","nrAudioChannels":2}]},"audioType":"audioBroadcast","doNotTrack":true,"type":"audio"},"playId":{"timestamp":77104261,"systemMemberId":"lsxlite-7df0cf7d-3b08-4550-bef3-232c0d0e4b91"}}]
```

`Tests/KefKitTests/Fixtures/player-data-googlecast.json`:

```json
[{"controls":{"pause":true,"next_":true,"playMode":{},"previous":true},"status":{"duration":0},"state":"playing","trackRoles":{"mediaData":{"metaData":{"externalAppName":"Roon","serviceNameOverride":"Casting Roon"}},"audioType":"audioBroadcast"},"mediaRoles":{"description":"Google Cast","title":"Google Cast","mediaData":{"metaData":{"live":true,"serviceID":"googlecast","playLogicPath":"googlecastlite:playlogic"}},"icon":"skin:iconGooglecast","timestamp":1789111456295,"audioType":"audioBroadcast","doNotTrack":true,"type":"audio","path":"googlecastlite:playlogic/Roon"},"playId":{"timestamp":76550711,"systemMemberId":"lsxlite-7df0cf7d-3b08-4550-bef3-232c0d0e4b91"}}]
```

`Tests/KefKitTests/Fixtures/volume.json`:

```json
[{"type":"i32_","i32_":30}]
```

`Tests/KefKitTests/Fixtures/mute.json`:

```json
[{"type":"bool_","bool_":false}]
```

`Tests/KefKitTests/Fixtures/poll-events.json`:

```json
[{"itemType":"update","itemValue":{"i64_":59172,"type":"i64_"},"path":"player:player/data/playTime","rowsEvents":[]},{"itemType":"update","itemValue":{"type":"i32_","i32_":42},"path":"player:volume","rowsEvents":[]}]
```

`Tests/KefKitTests/Fixtures.swift`:

```swift
import Foundation
import XCTest

func fixture(_ name: String) throws -> Data {
    guard let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures") else {
        throw XCTSkip("Missing fixture \(name).json")
    }
    return try Data(contentsOf: url)
}
```

- [ ] **Step 3: Write the failing JSONValue tests**

`Tests/KefKitTests/JSONValueTests.swift`:

```swift
import XCTest
@testable import KefKit

final class JSONValueTests: XCTestCase {
    func testParsesVolumeEnvelope() throws {
        let json = try JSONValue.parse(fixture("volume"))
        XCTAssertEqual(json[0]["type"].stringValue, "i32_")
        XCTAssertEqual(json[0]["i32_"].intValue, 30)
        XCTAssertTrue(json[0]["missing"].isNull)
        XCTAssertTrue(json[5].isNull)
    }

    func testParsesBoolAndString() throws {
        let json = try JSONValue.parse(Data(#"[{"type":"bool_","bool_":false},{"string_":"KEF LSX II LT"}]"#.utf8))
        XCTAssertEqual(json[0]["bool_"].boolValue, false)
        XCTAssertNil(json[0]["bool_"].intValue)
        XCTAssertEqual(json[1]["string_"].stringValue, "KEF LSX II LT")
    }

    func testParsesTopLevelStringFragment() throws {
        let json = try JSONValue.parse(Data(#""{eb808ddc-3d52-4382-93e1-cbd6652d74b8}""#.utf8))
        XCTAssertEqual(json.stringValue, "{eb808ddc-3d52-4382-93e1-cbd6652d74b8}")
    }

    func testLargeIntegerRoundTrips() throws {
        let json = try JSONValue.parse(Data(#"{"i64_":1789111456295}"#.utf8))
        XCTAssertEqual(json["i64_"].intValue, 1_789_111_456_295)
    }

    func testEncodesIntegralNumbersWithoutDecimalPoint() throws {
        let data = try JSONValue.i32(30).encoded()
        let text = String(decoding: data, as: UTF8.self)
        XCTAssertTrue(text.contains(#""i32_":30"#), text)
        XCTAssertFalse(text.contains("30.0"), text)
    }

    func testEnvelopeBuilders() {
        XCTAssertEqual(JSONValue.i32(7), .object(["type": .string("i32_"), "i32_": .number(7)]))
        XCTAssertEqual(JSONValue.boolEnvelope(true), .object(["type": .string("bool_"), "bool_": .bool(true)]))
        XCTAssertEqual(JSONValue.control("pause"), .object(["control": .string("pause")]))
    }

    func testEqualityBetweenParsedAndBuilt() throws {
        let parsed = try JSONValue.parse(Data(#"{"type":"i32_","i32_":30}"#.utf8))
        XCTAssertEqual(parsed, JSONValue.i32(30))
    }
}
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: compile error, `cannot find 'JSONValue' in scope`.

- [ ] **Step 5: Implement `JSONValue`**

`Sources/KefKit/JSONValue.swift`:

```swift
import Foundation

/// A tolerant, dynamically typed JSON tree. Every accessor returns `.null`
/// or `nil` instead of throwing, because the speaker omits fields freely.
public enum JSONValue: Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public subscript(key: String) -> JSONValue {
        if case .object(let dict) = self, let value = dict[key] { return value }
        return .null
    }

    public subscript(index: Int) -> JSONValue {
        if case .array(let items) = self, items.indices.contains(index) { return items[index] }
        return .null
    }

    public var isNull: Bool { if case .null = self { return true }; return false }

    public var stringValue: String? { if case .string(let s) = self { return s }; return nil }
    public var boolValue: Bool? { if case .bool(let b) = self { return b }; return nil }
    public var doubleValue: Double? { if case .number(let d) = self { return d }; return nil }
    public var intValue: Int? {
        guard case .number(let d) = self, d == d.rounded(), abs(d) < 9.0e15 else { return nil }
        return Int(d)
    }

    public static func parse(_ data: Data) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: data)
    }

    public func encoded() throws -> Data {
        try JSONEncoder().encode(self)
    }

    // MARK: Speaker value envelopes

    public static func i32(_ value: Int) -> JSONValue {
        .object(["type": .string("i32_"), "i32_": .number(Double(value))])
    }

    public static func boolEnvelope(_ value: Bool) -> JSONValue {
        .object(["type": .string("bool_"), "bool_": .bool(value)])
    }

    public static func control(_ command: String) -> JSONValue {
        .object(["control": .string(command)])
    }
}

extension JSONValue: Decodable {
    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null; return }
        if let b = try? container.decode(Bool.self) { self = .bool(b); return }
        if let d = try? container.decode(Double.self) { self = .number(d); return }
        if let s = try? container.decode(String.self) { self = .string(s); return }
        if let a = try? container.decode([JSONValue].self) { self = .array(a); return }
        if let o = try? container.decode([String: JSONValue].self) { self = .object(o); return }
        throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
    }
}

extension JSONValue: Encodable {
    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let b): try container.encode(b)
        case .number(let d):
            if d == d.rounded(), abs(d) < 9.0e15 { try container.encode(Int64(d)) } else { try container.encode(d) }
        case .string(let s): try container.encode(s)
        case .array(let a): try container.encode(a)
        case .object(let o): try container.encode(o)
        }
    }
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: `Executed 7 tests, with 0 failures`.

- [ ] **Step 7: Commit**

```bash
git add .gitignore apps/macos
git commit -m "feat(macos): scaffold KefNow package with JSONValue and speaker fixtures"
```

---

### Task 2: Models and `NowPlayingParser`

**Files:**
- Create: `apps/macos/Sources/KefKit/Models.swift`
- Create: `apps/macos/Sources/KefKit/NowPlayingParser.swift`
- Test: `apps/macos/Tests/KefKitTests/NowPlayingParserTests.swift`

**Interfaces:**
- Consumes: `JSONValue` (Task 1).
- Produces:
  - `public struct PhysicalSource: Equatable, Sendable { public let raw: String; public var displayName: String; public init(raw: String) }`, `public static let unknown = PhysicalSource(raw: "unknown")`.
  - `public enum SpeakerStatus: Equatable, Sendable { case powerOn, standby, unknown(String); public init(raw: String?) }`.
  - `public enum PlaybackState: Equatable, Sendable { case playing, paused, stopped, unknown(String); public init(raw: String?) }`.
  - `public struct Controls: Equatable, Sendable { public var pause: Bool; public var next: Bool; public var previous: Bool }`.
  - `public struct NowPlaying: Equatable, Sendable` with `state: PlaybackState`, `title: String?`, `artist: String?`, `album: String?`, `coverURL: URL?`, `durationMs: Int`, `serviceName: String?`, `serviceNameOverride: String?`, `serviceID: String?`, `controls: Controls?`; `public static let empty`; `public func headline(source: PhysicalSource) -> String`.
  - `public enum NowPlayingParser { public static func parse(_ json: JSONValue) -> NowPlaying }` accepting either the array-wrapped `getData` form or the bare object from an event.
  - `public enum KefPath` with static string constants: `volume`, `mute`, `maximumVolume`, `volumeStep`, `physicalSource`, `speakerStatus`, `deviceName`, `playerData`, `playTime`, `playerControl`.

- [ ] **Step 1: Write the failing parser tests**

`Tests/KefKitTests/NowPlayingParserTests.swift`:

```swift
import XCTest
@testable import KefKit

final class NowPlayingParserTests: XCTestCase {
    func testAirPlayHasFullMetadataAndNoControls() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay")))
        XCTAssertEqual(np.state, .playing)
        XCTAssertEqual(np.title, "Dr. Music")
        XCTAssertEqual(np.artist, "Blue Öyster Cult")
        XCTAssertEqual(np.album, "Extraterrestrial Live")
        XCTAssertEqual(np.coverURL?.absoluteString,
                       "http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e")
        XCTAssertEqual(np.durationMs, 219_000)
        XCTAssertEqual(np.serviceName, "AirPlay")
        XCTAssertEqual(np.serviceID, "airplay")
        XCTAssertNil(np.controls)
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "wifi")), "Dr. Music")
    }

    func testGoogleCastHasControlsAndFallsBackToServiceNameOverride() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-googlecast")))
        XCTAssertEqual(np.state, .playing)
        XCTAssertNil(np.title)
        XCTAssertNil(np.artist)
        XCTAssertNil(np.coverURL)
        XCTAssertEqual(np.durationMs, 0)
        XCTAssertEqual(np.serviceName, "Google Cast")
        XCTAssertEqual(np.serviceNameOverride, "Casting Roon")
        XCTAssertEqual(np.controls, Controls(pause: true, next: true, previous: true))
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "wifi")), "Casting Roon")
    }

    func testBareObjectFromEventIsAccepted() throws {
        let array = try JSONValue.parse(fixture("player-data-airplay"))
        let fromArray = NowPlayingParser.parse(array)
        let fromObject = NowPlayingParser.parse(array[0])
        XCTAssertEqual(fromArray, fromObject)
    }

    func testEmptyObjectFallsBackToSource() {
        let np = NowPlayingParser.parse(.object([:]))
        XCTAssertEqual(np, NowPlaying.empty)
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "optic")), "Optical")
        XCTAssertEqual(np.headline(source: PhysicalSource(raw: "someNewInput")), "someNewInput")
    }

    func testPartialControlsDefaultMissingFlagsToFalse() throws {
        let json = try JSONValue.parse(Data(#"{"controls":{"pause":true},"state":"paused"}"#.utf8))
        let np = NowPlayingParser.parse(json)
        XCTAssertEqual(np.state, .paused)
        XCTAssertEqual(np.controls, Controls(pause: true, next: false, previous: false))
    }

    func testEnumsFromRawStrings() {
        XCTAssertEqual(SpeakerStatus(raw: "powerOn"), .powerOn)
        XCTAssertEqual(SpeakerStatus(raw: "standby"), .standby)
        XCTAssertEqual(SpeakerStatus(raw: "weird"), .unknown("weird"))
        XCTAssertEqual(SpeakerStatus(raw: nil), .unknown(""))
        XCTAssertEqual(PlaybackState(raw: "stopped"), .stopped)
        XCTAssertEqual(PlaybackState(raw: nil), .unknown(""))
        XCTAssertEqual(PhysicalSource(raw: "wifi").displayName, "Wi-Fi")
        XCTAssertEqual(PhysicalSource(raw: "usb").displayName, "USB")
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: compile error, `cannot find 'NowPlayingParser' in scope`.

- [ ] **Step 3: Implement the models**

`Sources/KefKit/Models.swift`:

```swift
import Foundation

/// API paths used by the app. Observed on LSX II LT firmware 2.1.86.
public enum KefPath {
    public static let volume = "player:volume"
    public static let mute = "settings:/mediaPlayer/mute"
    public static let maximumVolume = "settings:/kef/host/maximumVolume"
    public static let volumeStep = "settings:/kef/host/volumeStep"
    public static let physicalSource = "settings:/kef/play/physicalSource"
    public static let speakerStatus = "settings:/kef/host/speakerStatus"
    public static let deviceName = "settings:/deviceName"
    public static let playerData = "player:player/data"
    public static let playTime = "player:player/data/playTime"
    public static let playerControl = "player:player/control"
}

/// Raw string wrapper, never an exhaustive enum: the LT's USB value is unverified.
public struct PhysicalSource: Equatable, Sendable {
    public let raw: String

    public init(raw: String) { self.raw = raw }

    public static let unknown = PhysicalSource(raw: "unknown")

    public var displayName: String {
        switch raw {
        case "wifi": return "Wi-Fi"
        case "bluetooth": return "Bluetooth"
        case "tv": return "HDMI"
        case "optic": return "Optical"
        case "coaxial": return "Coaxial"
        case "analog": return "Aux"
        case "usb": return "USB"
        case "standby": return "Standby"
        default: return raw
        }
    }
}

public enum SpeakerStatus: Equatable, Sendable {
    case powerOn
    case standby
    case unknown(String)

    public init(raw: String?) {
        switch raw {
        case "powerOn": self = .powerOn
        case "standby": self = .standby
        default: self = .unknown(raw ?? "")
        }
    }
}

public enum PlaybackState: Equatable, Sendable {
    case playing
    case paused
    case stopped
    case unknown(String)

    public init(raw: String?) {
        switch raw {
        case "playing": self = .playing
        case "paused": self = .paused
        case "stopped": self = .stopped
        default: self = .unknown(raw ?? "")
        }
    }
}

public struct Controls: Equatable, Sendable {
    public var pause: Bool
    public var next: Bool
    public var previous: Bool

    public init(pause: Bool, next: Bool, previous: Bool) {
        self.pause = pause
        self.next = next
        self.previous = previous
    }
}

public struct NowPlaying: Equatable, Sendable {
    public var state: PlaybackState
    public var title: String?
    public var artist: String?
    public var album: String?
    public var coverURL: URL?
    public var durationMs: Int
    public var serviceName: String?
    public var serviceNameOverride: String?
    public var serviceID: String?
    public var controls: Controls?

    public init(state: PlaybackState = .unknown(""), title: String? = nil, artist: String? = nil,
                album: String? = nil, coverURL: URL? = nil, durationMs: Int = 0,
                serviceName: String? = nil, serviceNameOverride: String? = nil,
                serviceID: String? = nil, controls: Controls? = nil) {
        self.state = state
        self.title = title
        self.artist = artist
        self.album = album
        self.coverURL = coverURL
        self.durationMs = durationMs
        self.serviceName = serviceName
        self.serviceNameOverride = serviceNameOverride
        self.serviceID = serviceID
        self.controls = controls
    }

    public static let empty = NowPlaying()

    /// Title fallback rule from the spec: title → serviceNameOverride → serviceName → source name.
    public func headline(source: PhysicalSource) -> String {
        title ?? serviceNameOverride ?? serviceName ?? source.displayName
    }
}
```

- [ ] **Step 4: Implement the parser**

`Sources/KefKit/NowPlayingParser.swift`:

```swift
import Foundation

public enum NowPlayingParser {
    /// Accepts the array-wrapped `getData` response or the bare object from an event.
    public static func parse(_ json: JSONValue) -> NowPlaying {
        let obj: JSONValue
        if case .array = json { obj = json[0] } else { obj = json }

        let track = obj["trackRoles"]
        let trackMeta = track["mediaData"]["metaData"]
        let mediaMeta = obj["mediaRoles"]["mediaData"]["metaData"]

        var controls: Controls?
        if case .object(let dict) = obj["controls"] {
            controls = Controls(
                pause: dict["pause"]?.boolValue ?? false,
                next: dict["next_"]?.boolValue ?? false,
                previous: dict["previous"]?.boolValue ?? false
            )
        }

        return NowPlaying(
            state: PlaybackState(raw: obj["state"].stringValue),
            title: track["title"].stringValue,
            artist: trackMeta["artist"].stringValue,
            album: trackMeta["album"].stringValue,
            coverURL: track["icon"].stringValue.flatMap { URL(string: $0) },
            durationMs: obj["status"]["duration"].intValue ?? 0,
            serviceName: obj["mediaRoles"]["title"].stringValue,
            serviceNameOverride: trackMeta["serviceNameOverride"].stringValue,
            serviceID: mediaMeta["serviceID"].stringValue,
            controls: controls
        )
    }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: `Executed 13 tests, with 0 failures`.

- [ ] **Step 6: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): add speaker models and tolerant now-playing parser"
```

---

### Task 3: `KefClient` over URLSession

**Files:**
- Create: `apps/macos/Sources/KefKit/SpeakerAPI.swift`
- Create: `apps/macos/Sources/KefKit/KefClient.swift`
- Create: `apps/macos/Tests/KefKitTests/StubURLProtocol.swift`
- Test: `apps/macos/Tests/KefKitTests/KefClientTests.swift`

**Interfaces:**
- Consumes: `JSONValue` (Task 1).
- Produces:
  - `public struct PollItem: Equatable, Sendable { public let path: String; public let itemType: String; public let value: JSONValue; public init(path:itemType:value:) }`.
  - `public enum KefError: Error, Equatable { case badHost(String); case transport(String); case http(status: Int, body: String); case invalidPath(String); case decode(path: String, detail: String) }`.
  - `public protocol SpeakerAPI: Sendable { func getData(path: String) async throws -> JSONValue; func setData(path: String, roles: String, value: JSONValue) async throws; func subscribe(paths: [String]) async throws -> String; func poll(queueId: String, timeout: Int) async throws -> [PollItem] }`.
  - `public final class KefClient: SpeakerAPI { public init(host: String, configuration: URLSessionConfiguration = .default) }`. `getData` returns the full array as sent by the speaker.

- [ ] **Step 1: Write the URLProtocol stub**

`Tests/KefKitTests/StubURLProtocol.swift`. Note: inside a `URLProtocol`, a POST body arrives as `httpBodyStream`, not `httpBody`; the helper reads it.

```swift
import Foundation

final class StubURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (Int, Data))?
    nonisolated(unsafe) static var requests: [URLRequest] = []

    static func reset() {
        handler = nil
        requests = []
    }

    static func makeSession() -> URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubURLProtocol.self]
        return config
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.requests.append(request)
        do {
            guard let handler = Self.handler else { throw URLError(.unsupportedURL) }
            let (status, body) = try handler(request)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1",
                                           headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

extension URLRequest {
    /// Reads the body of a request captured by a URLProtocol (delivered as a stream).
    func capturedBody() -> Data {
        if let body = httpBody { return body }
        guard let stream = httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let bufferSize = 4096
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let read = stream.read(buffer, maxLength: bufferSize)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}
```

- [ ] **Step 2: Write the failing client tests**

`Tests/KefKitTests/KefClientTests.swift`:

```swift
import XCTest
@testable import KefKit

final class KefClientTests: XCTestCase {
    var client: KefClient!

    override func setUp() {
        StubURLProtocol.reset()
        client = KefClient(host: "192.168.1.22", configuration: StubURLProtocol.makeSession())
    }

    func testGetDataBuildsQueryAndReturnsArray() async throws {
        StubURLProtocol.handler = { _ in (200, Data(#"[{"type":"i32_","i32_":30}]"#.utf8)) }
        let json = try await client.getData(path: "player:volume")
        XCTAssertEqual(json[0]["i32_"].intValue, 30)
        let req = StubURLProtocol.requests[0]
        XCTAssertEqual(req.httpMethod, "GET")
        let comps = URLComponents(url: req.url!, resolvingAgainstBaseURL: false)!
        XCTAssertEqual(comps.host, "192.168.1.22")
        XCTAssertEqual(comps.port, 80)
        XCTAssertEqual(comps.path, "/api/getData")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "path" })?.value, "player:volume")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "roles" })?.value, "value")
    }

    func testSetDataPostsJSONBody() async throws {
        StubURLProtocol.handler = { _ in (200, Data("true".utf8)) }
        try await client.setData(path: "player:volume", roles: "value", value: .i32(45))
        let req = StubURLProtocol.requests[0]
        XCTAssertEqual(req.httpMethod, "POST")
        XCTAssertEqual(req.url?.path, "/api/setData")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try JSONValue.parse(req.capturedBody())
        XCTAssertEqual(body["path"].stringValue, "player:volume")
        XCTAssertEqual(body["roles"].stringValue, "value")
        XCTAssertEqual(body["value"], .i32(45))
    }

    func testInvalidPathBecomesTypedError() async {
        StubURLProtocol.handler = { _ in
            (500, Data(#"{"error":{"name":"CMAbstractWorker::invalidPath","message":"Node at path 'player:source' does not exist"}}"#.utf8))
        }
        do {
            _ = try await client.getData(path: "player:source")
            XCTFail("expected throw")
        } catch let error as KefError {
            XCTAssertEqual(error, .invalidPath("player:source"))
        } catch {
            XCTFail("wrong error \(error)")
        }
    }

    func testOtherHTTPErrorsKeepStatusAndBody() async {
        StubURLProtocol.handler = { _ in (503, Data("busy".utf8)) }
        do {
            _ = try await client.getData(path: "player:volume")
            XCTFail("expected throw")
        } catch let error as KefError {
            XCTAssertEqual(error, .http(status: 503, body: "busy"))
        } catch {
            XCTFail("wrong error \(error)")
        }
    }

    func testTransportFailureIsWrapped() async {
        StubURLProtocol.handler = { _ in throw URLError(.cannotConnectToHost) }
        do {
            _ = try await client.getData(path: "player:volume")
            XCTFail("expected throw")
        } catch let error as KefError {
            if case .transport = error {} else { XCTFail("wrong case \(error)") }
        } catch {
            XCTFail("wrong error \(error)")
        }
    }

    func testSubscribePostsPathsAndReturnsQueueIdWithBraces() async throws {
        StubURLProtocol.handler = { _ in (200, Data(#""{eb808ddc-3d52-4382-93e1-cbd6652d74b8}""#.utf8)) }
        let id = try await client.subscribe(paths: ["player:volume", "settings:/mediaPlayer/mute"])
        XCTAssertEqual(id, "{eb808ddc-3d52-4382-93e1-cbd6652d74b8}")
        let req = StubURLProtocol.requests[0]
        XCTAssertEqual(req.url?.path, "/api/event/modifyQueue")
        let body = try JSONValue.parse(req.capturedBody())
        XCTAssertEqual(body["subscribe"][0]["path"].stringValue, "player:volume")
        XCTAssertEqual(body["subscribe"][0]["type"].stringValue, "itemWithValue")
        XCTAssertEqual(body["subscribe"][1]["path"].stringValue, "settings:/mediaPlayer/mute")
        if case .array(let unsub) = body["unsubscribe"] { XCTAssertTrue(unsub.isEmpty) } else { XCTFail("unsubscribe missing") }
    }

    func testPollPassesQueueIdAndTimeoutAndDecodesItems() async throws {
        StubURLProtocol.handler = { _ in (200, try fixture("poll-events")) }
        let items = try await client.poll(queueId: "{abc}", timeout: 10)
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].path, "player:player/data/playTime")
        XCTAssertEqual(items[0].itemType, "update")
        XCTAssertEqual(items[0].value["i64_"].intValue, 59172)
        XCTAssertEqual(items[1].value, .i32(42))
        let comps = URLComponents(url: StubURLProtocol.requests[0].url!, resolvingAgainstBaseURL: false)!
        XCTAssertEqual(comps.path, "/api/event/pollQueue")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "queueId" })?.value, "{abc}")
        XCTAssertEqual(comps.queryItems?.first(where: { $0.name == "timeout" })?.value, "10")
        XCTAssertEqual(StubURLProtocol.requests[0].timeoutInterval, 15)
    }

    func testBadHostThrowsBeforeNetwork() async {
        let bad = KefClient(host: "not a host", configuration: StubURLProtocol.makeSession())
        do {
            _ = try await bad.getData(path: "player:volume")
            XCTFail("expected throw")
        } catch let error as KefError {
            XCTAssertEqual(error, .badHost("not a host"))
        } catch {
            XCTFail("wrong error \(error)")
        }
        XCTAssertTrue(StubURLProtocol.requests.isEmpty)
    }
}
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: compile error, `cannot find 'KefClient' in scope`.

- [ ] **Step 4: Implement the protocol and client**

`Sources/KefKit/SpeakerAPI.swift`:

```swift
import Foundation

public struct PollItem: Equatable, Sendable {
    public let path: String
    public let itemType: String
    public let value: JSONValue

    public init(path: String, itemType: String, value: JSONValue) {
        self.path = path
        self.itemType = itemType
        self.value = value
    }
}

public enum KefError: Error, Equatable {
    case badHost(String)
    case transport(String)
    case http(status: Int, body: String)
    case invalidPath(String)
    case decode(path: String, detail: String)
}

/// The four speaker operations the app needs. `KefClient` is the real one;
/// tests inject fakes.
public protocol SpeakerAPI: Sendable {
    func getData(path: String) async throws -> JSONValue
    func setData(path: String, roles: String, value: JSONValue) async throws
    func subscribe(paths: [String]) async throws -> String
    func poll(queueId: String, timeout: Int) async throws -> [PollItem]
}
```

`Sources/KefKit/KefClient.swift`:

```swift
import Foundation

public final class KefClient: SpeakerAPI, @unchecked Sendable {
    private let host: String
    private let baseURL: URL?
    private let session: URLSession

    public init(host: String, configuration: URLSessionConfiguration = .default) {
        self.host = host
        var comps = URLComponents()
        comps.scheme = "http"
        comps.host = host
        comps.port = 80
        self.baseURL = host.contains(" ") ? nil : comps.url
        self.session = URLSession(configuration: configuration)
    }

    public func getData(path: String) async throws -> JSONValue {
        let url = try url("/api/getData", query: [("path", path), ("roles", "value")])
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = 15
        let data = try await send(request, path: path)
        return try decode(data, path: path)
    }

    public func setData(path: String, roles: String, value: JSONValue) async throws {
        let url = try url("/api/setData", query: [])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: JSONValue = .object(["path": .string(path), "roles": .string(roles), "value": value])
        request.httpBody = try body.encoded()
        _ = try await send(request, path: path)
    }

    public func subscribe(paths: [String]) async throws -> String {
        let url = try url("/api/event/modifyQueue", query: [])
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let entries = paths.map { JSONValue.object(["path": .string($0), "type": .string("itemWithValue")]) }
        let body: JSONValue = .object(["subscribe": .array(entries), "unsubscribe": .array([])])
        request.httpBody = try body.encoded()
        let data = try await send(request, path: "modifyQueue")
        guard let id = try decode(data, path: "modifyQueue").stringValue, !id.isEmpty else {
            throw KefError.decode(path: "modifyQueue", detail: "queue id missing")
        }
        return id
    }

    public func poll(queueId: String, timeout: Int) async throws -> [PollItem] {
        let url = try url("/api/event/pollQueue", query: [("queueId", queueId), ("timeout", String(timeout))])
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.timeoutInterval = TimeInterval(timeout + 5)
        let data = try await send(request, path: "pollQueue")
        let json = try decode(data, path: "pollQueue")
        guard case .array(let items) = json else {
            throw KefError.decode(path: "pollQueue", detail: "expected array")
        }
        return items.compactMap { item in
            guard let path = item["path"].stringValue else { return nil }
            return PollItem(path: path, itemType: item["itemType"].stringValue ?? "", value: item["itemValue"])
        }
    }

    // MARK: - Internals

    private func url(_ endpoint: String, query: [(String, String)]) throws -> URL {
        guard let baseURL, var comps = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw KefError.badHost(host)
        }
        comps.path = endpoint
        comps.queryItems = query.isEmpty ? nil : query.map { URLQueryItem(name: $0.0, value: $0.1) }
        guard let url = comps.url else { throw KefError.badHost(host) }
        return url
    }

    private func send(_ request: URLRequest, path: String) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw KefError.transport(error.localizedDescription)
        }
        guard let http = response as? HTTPURLResponse else {
            throw KefError.transport("non-HTTP response")
        }
        guard (200..<300).contains(http.statusCode) else {
            let body = String(decoding: data, as: UTF8.self)
            if body.contains("invalidPath") { throw KefError.invalidPath(path) }
            throw KefError.http(status: http.statusCode, body: body)
        }
        return data
    }

    private func decode(_ data: Data, path: String) throws -> JSONValue {
        do {
            return try JSONValue.parse(data)
        } catch {
            throw KefError.decode(path: path, detail: String(describing: error))
        }
    }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: `Executed 21 tests, with 0 failures`. If `testSetDataPostsJSONBody` fails with an empty body, the stub is reading `httpBody` while the system delivered a stream; `capturedBody()` handles both, so check that `request.httpBody` was set in `setData`.

- [ ] **Step 6: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): add KefClient with getData/setData and event queue calls"
```

---

### Task 4: `EventLoop` with reconnect and backoff

**Files:**
- Create: `apps/macos/Sources/KefKit/EventLoop.swift`
- Create: `apps/macos/Tests/KefKitTests/FakeAPI.swift`
- Test: `apps/macos/Tests/KefKitTests/EventLoopTests.swift`

**Interfaces:**
- Consumes: `SpeakerAPI`, `PollItem`, `KefPath` (Tasks 2–3).
- Produces:
  - `public enum EventLoopEvent: Equatable, Sendable { case connected; case items([PollItem]); case disconnected(String) }`.
  - `public final class EventLoop: Sendable { public static let subscribedPaths: [String]; public init(api: SpeakerAPI, pollTimeout: Int = 10, sleep: @escaping @Sendable (Int) async -> Void = EventLoop.defaultSleep); public func events() -> AsyncStream<EventLoopEvent>; public static func defaultSleep(_ seconds: Int) async }`.
  - Test helper `final class FakeAPI: SpeakerAPI` with scripted `getResponses`, `setCalls`, `setError`, `subscribeResults`, `pollResults`, and `pollRequests` counter; when `pollResults` is exhausted, `poll` suspends until cancelled.
  - Test helper `func waitUntil(timeout: TimeInterval = 2, _ condition: @escaping () -> Bool) async -> Bool`.

- [ ] **Step 1: Write the fake API and wait helper**

`Tests/KefKitTests/FakeAPI.swift`:

```swift
import Foundation
@testable import KefKit

final class FakeAPI: SpeakerAPI, @unchecked Sendable {
    private let lock = NSLock()

    var getResponses: [String: JSONValue] = [:]
    var getErrors: [String: KefError] = [:]
    private(set) var getCalls: [String] = []

    private(set) var setCalls: [(path: String, roles: String, value: JSONValue)] = []
    var setError: KefError?

    var subscribeResults: [Result<String, KefError>] = [.success("{q1}")]
    private(set) var subscribeCount = 0

    var pollResults: [Result<[PollItem], KefError>] = []
    private(set) var pollRequests: [String] = []

    func getData(path: String) async throws -> JSONValue {
        lock.lock(); defer { lock.unlock() }
        getCalls.append(path)
        if let error = getErrors[path] { throw error }
        return getResponses[path] ?? .array([.object([:])])
    }

    func setData(path: String, roles: String, value: JSONValue) async throws {
        lock.lock(); defer { lock.unlock() }
        setCalls.append((path, roles, value))
        if let setError { throw setError }
    }

    func subscribe(paths: [String]) async throws -> String {
        lock.lock()
        subscribeCount += 1
        let result = subscribeResults.count > 1 ? subscribeResults.removeFirst() : subscribeResults[0]
        lock.unlock()
        return try result.get()
    }

    func poll(queueId: String, timeout: Int) async throws -> [PollItem] {
        lock.lock()
        pollRequests.append(queueId)
        let next = pollResults.isEmpty ? nil : pollResults.removeFirst()
        lock.unlock()
        guard let next else {
            // Nothing scripted: behave like a quiet speaker until the loop is cancelled.
            try await Task.sleep(for: .seconds(3600))
            return []
        }
        return try next.get()
    }
}

func waitUntil(timeout: TimeInterval = 2, _ condition: @escaping @MainActor () -> Bool) async -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        if await MainActor.run(body: condition) { return true }
        try? await Task.sleep(for: .milliseconds(10))
    }
    return await MainActor.run(body: condition)
}
```

- [ ] **Step 2: Write the failing event loop tests**

`Tests/KefKitTests/EventLoopTests.swift`:

```swift
import XCTest
@testable import KefKit

final class EventLoopTests: XCTestCase {
    func testSubscribesThenEmitsConnectedAndItems() async throws {
        let api = FakeAPI()
        let item = PollItem(path: KefPath.volume, itemType: "update", value: .i32(42))
        api.pollResults = [.success([]), .success([item])]
        let loop = EventLoop(api: api, pollTimeout: 10, sleep: { _ in })

        var received: [EventLoopEvent] = []
        for await event in loop.events() {
            received.append(event)
            if received.count == 2 { break }
        }
        XCTAssertEqual(received, [.connected, .items([item])])
        XCTAssertEqual(api.pollRequests.first, "{q1}")
    }

    func testPollFailureResubscribesWithBackoffAndReconnects() async throws {
        let api = FakeAPI()
        api.subscribeResults = [.success("{q1}"), .success("{q2}")]
        api.pollResults = [.failure(.http(status: 500, body: "gone")), .success([])]
        var sleeps: [Int] = []
        let sleepLock = NSLock()
        let loop = EventLoop(api: api, pollTimeout: 10, sleep: { seconds in
            sleepLock.lock(); sleeps.append(seconds); sleepLock.unlock()
        })

        var received: [EventLoopEvent] = []
        for await event in loop.events() {
            received.append(event)
            if received.count == 3 { break }
        }
        XCTAssertEqual(received[0], .connected)
        if case .disconnected = received[1] {} else { XCTFail("expected disconnected, got \(received[1])") }
        XCTAssertEqual(received[2], .connected)
        XCTAssertEqual(api.subscribeCount, 2)
        XCTAssertEqual(api.pollRequests.first, "{q1}")
        XCTAssertTrue(api.pollRequests.dropFirst().allSatisfy { $0 == "{q2}" }, "\(api.pollRequests)")
        XCTAssertEqual(sleeps, [1])
    }

    func testBackoffDoublesAndCapsAt15() async throws {
        let api = FakeAPI()
        api.subscribeResults = [
            .failure(.transport("down")), .failure(.transport("down")), .failure(.transport("down")),
            .failure(.transport("down")), .failure(.transport("down")), .failure(.transport("down")),
            .success("{q}"),
        ]
        var sleeps: [Int] = []
        let sleepLock = NSLock()
        let loop = EventLoop(api: api, pollTimeout: 10, sleep: { seconds in
            sleepLock.lock(); sleeps.append(seconds); sleepLock.unlock()
        })
        for await event in loop.events() {
            if event == .connected { break }
        }
        XCTAssertEqual(sleeps, [1, 2, 4, 8, 15, 15])
    }

    func testCancellationEndsStream() async throws {
        let api = FakeAPI()
        let loop = EventLoop(api: api, sleep: { _ in })
        let task = Task {
            var count = 0
            for await _ in loop.events() { count += 1 }
            return count
        }
        try await Task.sleep(for: .milliseconds(100))
        task.cancel()
        let count = await task.value
        XCTAssertEqual(count, 1) // only .connected before the quiet poll was cancelled
    }
}
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: compile error, `cannot find 'EventLoop' in scope`.

- [ ] **Step 4: Implement the event loop**

`Sources/KefKit/EventLoop.swift`:

```swift
import Foundation

public enum EventLoopEvent: Equatable, Sendable {
    case connected
    case items([PollItem])
    case disconnected(String)
}

/// Subscribe → long-poll → emit, forever. On any failure it emits
/// `.disconnected`, sleeps with backoff (1, 2, 4, 8, 15 s), resubscribes
/// and emits `.connected` again so the consumer can refetch state.
public final class EventLoop: Sendable {
    public static let subscribedPaths: [String] = [
        KefPath.volume,
        KefPath.mute,
        KefPath.physicalSource,
        KefPath.speakerStatus,
        KefPath.maximumVolume,
        KefPath.deviceName,
        KefPath.playerData,
        KefPath.playTime,
    ]

    private let api: SpeakerAPI
    private let pollTimeout: Int
    private let sleep: @Sendable (Int) async -> Void

    public init(api: SpeakerAPI, pollTimeout: Int = 10,
                sleep: @escaping @Sendable (Int) async -> Void = EventLoop.defaultSleep) {
        self.api = api
        self.pollTimeout = pollTimeout
        self.sleep = sleep
    }

    public static func defaultSleep(_ seconds: Int) async {
        try? await Task.sleep(for: .seconds(seconds))
    }

    public func events() -> AsyncStream<EventLoopEvent> {
        AsyncStream { continuation in
            let task = Task { [api, pollTimeout, sleep] in
                var backoff = 1
                while !Task.isCancelled {
                    do {
                        let queueId = try await api.subscribe(paths: Self.subscribedPaths)
                        continuation.yield(.connected)
                        backoff = 1
                        while !Task.isCancelled {
                            let items = try await api.poll(queueId: queueId, timeout: pollTimeout)
                            if !items.isEmpty { continuation.yield(.items(items)) }
                        }
                    } catch is CancellationError {
                        break
                    } catch {
                        if Task.isCancelled { break }
                        continuation.yield(.disconnected(String(describing: error)))
                        await sleep(backoff)
                        backoff = min(backoff * 2, 15)
                    }
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: `Executed 25 tests, with 0 failures`.

- [ ] **Step 6: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): add long-poll EventLoop with reconnect backoff"
```

---

### Task 5: `SpeakerStore` — state, writes, coalescing, echo suppression

**Files:**
- Modify: `apps/macos/Sources/KefKit/Models.swift` (append `TransportAvailability` and the `NowPlaying.transport` rule)
- Create: `apps/macos/Sources/KefKit/SpeakerStore.swift`
- Test: `apps/macos/Tests/KefKitTests/TransportAvailabilityTests.swift`
- Test: `apps/macos/Tests/KefKitTests/SpeakerStoreTests.swift`

**Interfaces:**
- Consumes: `SpeakerAPI`, `EventLoop`, `EventLoopEvent`, `PollItem`, models, `KefPath`, `NowPlayingParser`.
- Produces `public struct TransportAvailability: Equatable, Sendable { public var previous: Bool; public var next: Bool; public var playPause: Bool; public var hint: String?; public init(previous:next:playPause:hint:); public static let none }` and `extension NowPlaying { public var transport: TransportAvailability }` implementing the transport rule: explicit `controls` win; AirPlay without controls → pause only while playing, hint `"Paused. Resume from the AirPlay source."` when not playing; anything else without controls → `.none`.
- Produces `@MainActor @Observable public final class SpeakerStore`:
  - `public enum Connection: Equatable { case connecting, connected, reconnecting(String) }`
  - read-only state: `volume: Int`, `maxVolume: Int`, `isMuted: Bool`, `source: PhysicalSource`, `status: SpeakerStatus`, `nowPlaying: NowPlaying`, `playTimeMs: Int`, `deviceName: String`, `connection: Connection`, `lastError: String?`, `isStandby: Bool`, `headline: String`, `sourceLine: String`.
  - `public init(api: SpeakerAPI, coalesceInterval: Duration = .milliseconds(100), echoTTL: TimeInterval = 2)`
  - `public func start()`, `public func stop()`, `public func refreshAll() async`, `public func apply(_ item: PollItem)`
  - `public func setVolume(_ value: Int)`, `public func toggleMute() async`, `public func playPause() async`, `public func next() async`, `public func previous() async`
  - `public let api: SpeakerAPI` (the settings "Test" button uses it).

- [ ] **Step 0a: Write the failing transport-availability tests**

`Tests/KefKitTests/TransportAvailabilityTests.swift`:

```swift
import XCTest
@testable import KefKit

final class TransportAvailabilityTests: XCTestCase {
    func testExplicitControlsWin() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-googlecast")))
        XCTAssertEqual(np.transport, TransportAvailability(previous: true, next: true, playPause: true, hint: nil))
    }

    func testAirPlayPlayingAllowsPauseOnly() throws {
        let np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay")))
        XCTAssertEqual(np.transport, TransportAvailability(previous: false, next: false, playPause: true, hint: nil))
    }

    func testAirPlayPausedDisablesEverythingAndHints() throws {
        var np = NowPlayingParser.parse(try JSONValue.parse(fixture("player-data-airplay")))
        np.state = .paused
        XCTAssertEqual(np.transport,
                       TransportAvailability(previous: false, next: false, playPause: false,
                                             hint: "Paused. Resume from the AirPlay source."))
    }

    func testAirPlayWithExplicitControlsUsesThem() {
        let np = NowPlaying(state: .paused, serviceID: "airplay", controls: Controls(pause: true, next: false, previous: false))
        XCTAssertEqual(np.transport, TransportAvailability(previous: false, next: false, playPause: true, hint: nil))
    }

    func testUnknownServiceWithoutControlsIsDisabled() {
        XCTAssertEqual(NowPlaying(state: .playing, serviceID: nil).transport, .none)
        XCTAssertEqual(NowPlaying(state: .playing, serviceID: "spotify").transport, .none)
        XCTAssertEqual(NowPlaying.empty.transport, .none)
    }
}
```

Run: `cd apps/macos && swift test 2>&1 | tail -20` — expected: compile error, `cannot find 'TransportAvailability' in scope`.

- [ ] **Step 0b: Implement the transport rule**

Append to `Sources/KefKit/Models.swift`:

```swift
/// Which transport buttons the widget may offer. Mirrors the KEF Connect app:
/// over AirPlay only pause works, and once paused the stream has to be resumed
/// at its source (Roon or the Apple device), not at the speaker.
public struct TransportAvailability: Equatable, Sendable {
    public var previous: Bool
    public var next: Bool
    public var playPause: Bool
    /// Shown under the transport row when playback must be resumed elsewhere.
    public var hint: String?

    public init(previous: Bool, next: Bool, playPause: Bool, hint: String? = nil) {
        self.previous = previous
        self.next = next
        self.playPause = playPause
        self.hint = hint
    }

    public static let none = TransportAvailability(previous: false, next: false, playPause: false)
}

extension NowPlaying {
    public var transport: TransportAvailability {
        if let controls {
            return TransportAvailability(previous: controls.previous, next: controls.next, playPause: controls.pause)
        }
        if serviceID == "airplay" {
            let playing = state == .playing
            return TransportAvailability(previous: false, next: false, playPause: playing,
                                         hint: playing ? nil : "Paused. Resume from the AirPlay source.")
        }
        return .none
    }
}
```

Run: `cd apps/macos && swift test 2>&1 | tail -20` — expected: `Executed 30 tests, with 0 failures`.

- [ ] **Step 1: Write the failing store tests**

`Tests/KefKitTests/SpeakerStoreTests.swift`:

```swift
import XCTest
@testable import KefKit

@MainActor
final class SpeakerStoreTests: XCTestCase {
    private func makeAPI() throws -> FakeAPI {
        let api = FakeAPI()
        api.getResponses = [
            KefPath.volume: try JSONValue.parse(fixture("volume")),
            KefPath.mute: try JSONValue.parse(fixture("mute")),
            KefPath.maximumVolume: .array([.i32(100)]),
            KefPath.physicalSource: .array([.object(["type": .string("kefPhysicalSource"), "kefPhysicalSource": .string("wifi")])]),
            KefPath.speakerStatus: .array([.object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("powerOn")])]),
            KefPath.deviceName: .array([.object(["type": .string("string_"), "string_": .string("KEF LSX II LT")])]),
            KefPath.playerData: try JSONValue.parse(fixture("player-data-airplay")),
            KefPath.playTime: .array([.object(["type": .string("i64_"), "i64_": .number(5000)])]),
        ]
        return api
    }

    func testStartConnectsAndLoadsInitialState() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.connection == .connected && store.nowPlaying.title == "Dr. Music" }
        XCTAssertTrue(ok)
        XCTAssertEqual(store.volume, 30)
        XCTAssertFalse(store.isMuted)
        XCTAssertEqual(store.maxVolume, 100)
        XCTAssertEqual(store.source, PhysicalSource(raw: "wifi"))
        XCTAssertEqual(store.status, .powerOn)
        XCTAssertEqual(store.deviceName, "KEF LSX II LT")
        XCTAssertEqual(store.playTimeMs, 5000)
        XCTAssertEqual(store.headline, "Dr. Music")
        XCTAssertEqual(store.sourceLine, "AirPlay · Wi-Fi")
    }

    func testEventsUpdateState() async throws {
        let api = try makeAPI()
        api.pollResults = [.success([
            PollItem(path: KefPath.volume, itemType: "update", value: .i32(55)),
            PollItem(path: KefPath.mute, itemType: "update", value: .boolEnvelope(true)),
            PollItem(path: KefPath.playTime, itemType: "update", value: .object(["type": .string("i64_"), "i64_": .number(60172)])),
            PollItem(path: KefPath.speakerStatus, itemType: "update",
                     value: .object(["type": .string("kefSpeakerStatus"), "kefSpeakerStatus": .string("standby")])),
            PollItem(path: KefPath.playerData, itemType: "update", value: try JSONValue.parse(fixture("player-data-googlecast"))[0]),
        ])]
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let ok = await waitUntil { store.volume == 55 }
        XCTAssertTrue(ok)
        XCTAssertTrue(store.isMuted)
        XCTAssertEqual(store.playTimeMs, 60172)
        XCTAssertTrue(store.isStandby)
        XCTAssertEqual(store.headline, "Casting Roon")
    }

    func testDisconnectedMarksReconnectingAndKeepsState() async throws {
        let api = try makeAPI()
        api.subscribeResults = [.success("{q1}"), .success("{q2}")]
        api.pollResults = [.failure(.transport("cable pulled"))]
        let store = SpeakerStore(api: api)
        store.start()
        defer { store.stop() }
        let sawReconnecting = await waitUntil(timeout: 4) {
            if case .reconnecting = store.connection { return true }
            return false
        }
        XCTAssertTrue(sawReconnecting)
        XCTAssertEqual(store.volume, 30)
        let recovered = await waitUntil(timeout: 4) { store.connection == .connected && api.subscribeCount == 2 }
        XCTAssertTrue(recovered)
    }

    func testSetVolumeIsOptimisticClampedAndCoalesced() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(50))

        // A synchronous burst: the writer task only runs once we suspend, so one write with the last value.
        for v in [31, 32, 33, 34, 35, 140] {
            store.setVolume(v)
        }
        XCTAssertEqual(store.volume, 100) // clamped to maxVolume immediately
        _ = await waitUntil { api.setCalls.count == 1 }
        XCTAssertEqual(api.setCalls.last?.value, .i32(100))

        // A value written immediately, then two more during the 50 ms coalescing sleep: only the last is written.
        store.setVolume(50)
        _ = await waitUntil { api.setCalls.count == 2 }
        store.setVolume(51)
        store.setVolume(52)
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(api.setCalls.map(\.value), [.i32(100), .i32(50), .i32(52)])
        XCTAssertEqual(api.setCalls.last?.path, KefPath.volume)
        XCTAssertEqual(api.setCalls.last?.roles, "value")
    }

    func testEchoOfOwnWriteIsIgnoredButOtherValuesApply() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10))
        store.setVolume(40)
        _ = await waitUntil { api.setCalls.count == 1 }
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(40))) // echo
        XCTAssertEqual(store.volume, 40)
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(41))) // remote
        XCTAssertEqual(store.volume, 41)
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(40))) // echo already consumed → real
        XCTAssertEqual(store.volume, 40)
    }

    func testExpiredEchoIsApplied() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10), echoTTL: 0.05)
        store.setVolume(40)
        _ = await waitUntil { api.setCalls.count == 1 }
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(20))) // remote changed meanwhile
        XCTAssertEqual(store.volume, 20)
        try await Task.sleep(for: .milliseconds(100))
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(40))) // late echo, expired → applied
        XCTAssertEqual(store.volume, 40)
    }

    func testFailedVolumeWriteRevertsFromSpeaker() async throws {
        let api = try makeAPI()
        api.setError = .http(status: 500, body: "nope")
        let store = SpeakerStore(api: api, coalesceInterval: .milliseconds(10))
        store.apply(PollItem(path: KefPath.volume, itemType: "update", value: .i32(30)))
        store.setVolume(70)
        XCTAssertEqual(store.volume, 70)
        let reverted = await waitUntil { store.volume == 30 && store.lastError != nil }
        XCTAssertTrue(reverted)
    }

    func testToggleMuteWritesBoolEnvelopeAndRevertsOnFailure() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        await store.toggleMute()
        XCTAssertTrue(store.isMuted)
        XCTAssertEqual(api.setCalls.last?.path, KefPath.mute)
        XCTAssertEqual(api.setCalls.last?.value, .boolEnvelope(true))

        api.setError = .transport("down")
        await store.toggleMute()
        XCTAssertTrue(store.isMuted) // reverted back to true after failed write of false
        XCTAssertNotNil(store.lastError)
    }

    func testTransportCommandsUseActivateRole() async throws {
        let api = try makeAPI()
        let store = SpeakerStore(api: api)
        await store.playPause()
        await store.next()
        await store.previous()
        XCTAssertEqual(api.setCalls.map(\.path), [KefPath.playerControl, KefPath.playerControl, KefPath.playerControl])
        XCTAssertEqual(api.setCalls.map(\.roles), ["activate", "activate", "activate"])
        XCTAssertEqual(api.setCalls.map(\.value), [.control("pause"), .control("next"), .control("previous")])
    }

    func testInvalidPathDuringRefreshDoesNotBreakOthers() async throws {
        let api = try makeAPI()
        api.getErrors[KefPath.playTime] = .invalidPath(KefPath.playTime)
        let store = SpeakerStore(api: api)
        await store.refreshAll()
        XCTAssertEqual(store.volume, 30)
        XCTAssertEqual(store.deviceName, "KEF LSX II LT")
        XCTAssertEqual(store.playTimeMs, 0)
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: compile error, `cannot find 'SpeakerStore' in scope`.

- [ ] **Step 3: Implement the store**

`Sources/KefKit/SpeakerStore.swift`:

```swift
import Foundation
import Observation
import os

@MainActor
@Observable
public final class SpeakerStore {
    public enum Connection: Equatable {
        case connecting
        case connected
        case reconnecting(String)
    }

    public private(set) var volume: Int = 0
    public private(set) var maxVolume: Int = 100
    public private(set) var isMuted: Bool = false
    public private(set) var source: PhysicalSource = .unknown
    public private(set) var status: SpeakerStatus = .unknown("")
    public private(set) var nowPlaying: NowPlaying = .empty
    public private(set) var playTimeMs: Int = 0
    public private(set) var deviceName: String = ""
    public private(set) var connection: Connection = .connecting
    public private(set) var lastError: String?

    public let api: SpeakerAPI

    @ObservationIgnored private let loop: EventLoop
    @ObservationIgnored private let coalesceInterval: Duration
    @ObservationIgnored private let echoTTL: TimeInterval
    @ObservationIgnored private var loopTask: Task<Void, Never>?
    @ObservationIgnored private var pendingVolume: Int?
    @ObservationIgnored private var volumeWriter: Task<Void, Never>?
    @ObservationIgnored private var expectedEchoes: [String: (value: JSONValue, at: Date)] = [:]
    @ObservationIgnored private var reportedInvalidPaths: Set<String> = []
    @ObservationIgnored private let log = Logger(subsystem: "com.fvoska.kefnow", category: "store")

    public init(api: SpeakerAPI, coalesceInterval: Duration = .milliseconds(100), echoTTL: TimeInterval = 2) {
        self.api = api
        self.loop = EventLoop(api: api)
        self.coalesceInterval = coalesceInterval
        self.echoTTL = echoTTL
    }

    // MARK: Derived

    public var isStandby: Bool { status == .standby }

    public var headline: String { nowPlaying.headline(source: source) }

    public var sourceLine: String {
        [nowPlaying.serviceName, source.displayName].compactMap { $0 }.joined(separator: " · ")
    }

    // MARK: Lifecycle

    public func start() {
        guard loopTask == nil else { return }
        connection = .connecting
        loopTask = Task { [weak self] in
            guard let self else { return }
            for await event in self.loop.events() {
                if Task.isCancelled { break }
                await self.handle(event)
            }
        }
    }

    public func stop() {
        loopTask?.cancel()
        loopTask = nil
        volumeWriter?.cancel()
        volumeWriter = nil
    }

    private func handle(_ event: EventLoopEvent) async {
        switch event {
        case .connected:
            connection = .connected
            await refreshAll()
        case .disconnected(let reason):
            connection = .reconnecting(reason)
        case .items(let items):
            items.forEach(apply)
        }
    }

    /// Fetches every subscribed path once and feeds it through `apply`.
    public func refreshAll() async {
        for path in EventLoop.subscribedPaths {
            do {
                let json = try await api.getData(path: path)
                apply(PollItem(path: path, itemType: "update", value: json[0]))
            } catch let error as KefError {
                switch error {
                case .invalidPath:
                    if !reportedInvalidPaths.contains(path) {
                        reportedInvalidPaths.insert(path)
                        log.error("Path not on this firmware: \(path, privacy: .public)")
                    }
                case .transport(let detail):
                    connection = .reconnecting(detail)
                    return
                default:
                    log.error("getData \(path, privacy: .public) failed: \(String(describing: error), privacy: .public)")
                }
            } catch {
                log.error("getData \(path, privacy: .public) failed: \(String(describing: error), privacy: .public)")
            }
        }
    }

    // MARK: Applying speaker state

    public func apply(_ item: PollItem) {
        if consumeEcho(path: item.path, value: item.value) { return }
        switch item.path {
        case KefPath.volume:
            if let v = item.value["i32_"].intValue { volume = v }
        case KefPath.mute:
            if let m = item.value["bool_"].boolValue { isMuted = m }
        case KefPath.maximumVolume:
            if let m = item.value["i32_"].intValue, m > 0 { maxVolume = m }
        case KefPath.physicalSource:
            if let s = item.value["kefPhysicalSource"].stringValue { source = PhysicalSource(raw: s) }
        case KefPath.speakerStatus:
            status = SpeakerStatus(raw: item.value["kefSpeakerStatus"].stringValue)
        case KefPath.deviceName:
            if let n = item.value["string_"].stringValue { deviceName = n }
        case KefPath.playerData:
            nowPlaying = NowPlayingParser.parse(item.value)
        case KefPath.playTime:
            if let t = item.value["i64_"].intValue { playTimeMs = t }
        default:
            break
        }
    }

    private func consumeEcho(path: String, value: JSONValue) -> Bool {
        guard let expected = expectedEchoes[path] else { return false }
        if Date().timeIntervalSince(expected.at) > echoTTL {
            expectedEchoes[path] = nil
            return false
        }
        guard expected.value == value else { return false }
        expectedEchoes[path] = nil
        return true
    }

    // MARK: Writes

    public func setVolume(_ value: Int) {
        let clamped = min(max(value, 0), maxVolume)
        volume = clamped
        pendingVolume = clamped
        guard volumeWriter == nil else { return }
        volumeWriter = Task { [weak self] in
            guard let self else { return }
            while let next = self.pendingVolume, !Task.isCancelled {
                self.pendingVolume = nil
                let ok = await self.write(path: KefPath.volume, roles: "value", value: .i32(next))
                if !ok { await self.revertVolume() }
                try? await Task.sleep(for: self.coalesceInterval)
            }
            self.volumeWriter = nil
        }
    }

    public func toggleMute() async {
        let target = !isMuted
        isMuted = target
        let ok = await write(path: KefPath.mute, roles: "value", value: .boolEnvelope(target))
        if !ok { isMuted = !target }
    }

    public func playPause() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("pause")) }
    public func next() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("next")) }
    public func previous() async { _ = await write(path: KefPath.playerControl, roles: "activate", value: .control("previous")) }

    /// Records the expected echo, performs the write, and reports failure.
    private func write(path: String, roles: String, value: JSONValue) async -> Bool {
        if roles == "value" { expectedEchoes[path] = (value, Date()) }
        do {
            try await api.setData(path: path, roles: roles, value: value)
            lastError = nil
            return true
        } catch {
            expectedEchoes[path] = nil
            lastError = "Write to \(path) failed: \(String(describing: error))"
            log.error("\(self.lastError ?? "", privacy: .public)")
            return false
        }
    }

    private func revertVolume() async {
        guard let json = try? await api.getData(path: KefPath.volume), let v = json[0]["i32_"].intValue else { return }
        volume = v
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/macos && swift test 2>&1 | tail -30`
Expected: `Executed 40 tests, with 0 failures`. If `testSetVolumeIsOptimisticClampedAndCoalesced` fails on the write list, check that `setVolume` only spawns a writer when none is running and that the writer re-reads `pendingVolume` after each sleep.

- [ ] **Step 5: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): add SpeakerStore with coalesced writes, echo suppression, and transport rule"
```

---

### Task 6: App shell, bundle script, first launch

**Files:**
- Delete: `apps/macos/Sources/KefNow/main.swift`
- Create: `apps/macos/Sources/KefNow/KefNowApp.swift`
- Create: `apps/macos/Sources/KefNow/AppModel.swift`
- Create: `apps/macos/Sources/KefNow/RootView.swift`
- Create: `apps/macos/Sources/KefNow/HeaderView.swift`
- Create: `apps/macos/Sources/KefNow/SettingsView.swift`
- Create: `apps/macos/Sources/KefNow/SetupView.swift`
- Create: `apps/macos/Support/Info.plist`
- Create: `apps/macos/scripts/bundle.sh`
- Create: `apps/macos/README.md`

**Interfaces:**
- Consumes: `SpeakerStore`, `KefClient`, `KefPath`.
- Produces: `@MainActor @Observable final class AppModel { var host: String?; private(set) var store: SpeakerStore?; func connect(to host: String); func restart() }` (`host == nil` is first run, `store == nil` then); views `RootView(model:)`, `HeaderView(store:showSettings:)`, `SettingsView(model:)`, `SetupView(model:)` (manual entry only; Task 8 adds the discovered-speakers picker at the `// TASK 8` marker). Task 7 adds `NowPlayingView`, `TransportView`, `VolumeView` and wires them into `RootView` where the `// TASK 7` marker is.

- [ ] **Step 1: Replace the placeholder with the app entry point and model**

Delete `Sources/KefNow/main.swift`, then create:

`Sources/KefNow/KefNowApp.swift`:

```swift
import SwiftUI
import KefKit

@main
struct KefNowApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        MenuBarExtra("KEF Now", systemImage: "hifispeaker.2") {
            RootView(model: model)
        }
        .menuBarExtraStyle(.window)
    }
}
```

`Sources/KefNow/AppModel.swift`:

```swift
import Foundation
import Observation
import KefKit

@MainActor
@Observable
final class AppModel {
    static let hostKey = "kefHost"

    /// nil until the user picks or enters a speaker (first-run setup screen).
    var host: String? {
        didSet {
            guard host != oldValue else { return }
            if let host, !host.isEmpty {
                UserDefaults.standard.set(host, forKey: Self.hostKey)
            } else {
                UserDefaults.standard.removeObject(forKey: Self.hostKey)
            }
            restart()
        }
    }

    /// nil while no host is configured.
    private(set) var store: SpeakerStore?

    init() {
        let saved = UserDefaults.standard.string(forKey: Self.hostKey)?.trimmingCharacters(in: .whitespaces)
        host = (saved?.isEmpty == false) ? saved : nil
        restart()
    }

    func connect(to host: String) {
        self.host = host
    }

    func restart() {
        store?.stop()
        guard let host, !host.isEmpty else {
            store = nil
            return
        }
        let newStore = SpeakerStore(api: KefClient(host: host))
        newStore.start()
        store = newStore
    }
}
```

- [ ] **Step 2: Create the root, header, and settings views**

`Sources/KefNow/RootView.swift`:

```swift
import SwiftUI
import KefKit

struct RootView: View {
    @Bindable var model: AppModel
    @State private var showSettings = false

    var body: some View {
        Group {
            if let store = model.store {
                widget(store)
            } else {
                SetupView(model: model)
            }
        }
        .padding(14)
        .frame(width: 320)
    }

    @ViewBuilder
    private func widget(_ store: SpeakerStore) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HeaderView(store: store, showSettings: $showSettings)
            if showSettings {
                SettingsView(model: model)
                Divider()
            }
            // TASK 7: now playing, transport, volume
            if let error = store.lastError {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .lineLimit(2)
            }
        }
    }
}
```

`Sources/KefNow/SetupView.swift` (first run; Task 8 adds discovery at the marker):

```swift
import SwiftUI
import KefKit

struct SetupView: View {
    @Bindable var model: AppModel
    @State private var manualHost: String = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Connect to your KEF speaker")
                .font(.headline)
            Text("KEF Now controls a KEF LSX II, LS50 Wireless II or LS60 over your local network.")
                .font(.caption)
                .foregroundStyle(.secondary)
            // TASK 8: discovered speakers
            Text("Speaker IP address")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack {
                TextField("192.168.1.22", text: $manualHost)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(connect)
                Button("Connect", action: connect)
                    .disabled(trimmedHost.isEmpty)
            }
        }
    }

    private var trimmedHost: String { manualHost.trimmingCharacters(in: .whitespaces) }

    private func connect() {
        guard !trimmedHost.isEmpty else { return }
        model.connect(to: trimmedHost)
    }
}
```

`Sources/KefNow/HeaderView.swift`:

```swift
import SwiftUI
import KefKit

struct HeaderView: View {
    let store: SpeakerStore
    @Binding var showSettings: Bool

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
                .help(statusText)
            Text(store.deviceName.isEmpty ? "KEF Now" : store.deviceName)
                .font(.headline)
                .lineLimit(1)
            Spacer()
            Button {
                showSettings.toggle()
            } label: {
                Image(systemName: "gearshape")
            }
            .buttonStyle(.borderless)
            .help("Speaker address")
            Button {
                NSApplication.shared.terminate(nil)
            } label: {
                Image(systemName: "power")
            }
            .buttonStyle(.borderless)
            .help("Quit KEF Now")
        }
    }

    private var dotColor: Color {
        switch store.connection {
        case .connected: return .green
        case .connecting: return .gray
        case .reconnecting: return .orange
        }
    }

    private var statusText: String {
        switch store.connection {
        case .connected: return "Connected"
        case .connecting: return "Connecting…"
        case .reconnecting(let reason): return "Reconnecting: \(reason)"
        }
    }
}
```

`Sources/KefNow/SettingsView.swift`:

```swift
import SwiftUI
import KefKit

struct SettingsView: View {
    @Bindable var model: AppModel
    @State private var draftHost: String = ""
    @State private var testResult: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Speaker address").font(.caption).foregroundStyle(.secondary)
            HStack {
                TextField("192.168.1.22", text: $draftHost)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(save)
                Button("Save", action: save)
                    .disabled(draftHost.trimmingCharacters(in: .whitespaces).isEmpty)
                Button("Test") { Task { await test() } }
            }
            if let testResult {
                Text(testResult).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .onAppear { draftHost = model.host ?? "" }
    }

    private func save() {
        let trimmed = draftHost.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        model.host = trimmed
        testResult = nil
    }

    private func test() async {
        let host = draftHost.trimmingCharacters(in: .whitespaces)
        let client = KefClient(host: host)
        do {
            let json = try await client.getData(path: KefPath.deviceName)
            testResult = "OK: \(json[0]["string_"].stringValue ?? "unnamed speaker")"
        } catch {
            testResult = "Failed: \(String(describing: error))"
        }
    }
}
```

- [ ] **Step 3: Add the Info.plist and bundle script**

`Support/Info.plist`. `NSAllowsArbitraryLoads` is set because the app only ever talks plain HTTP to a LAN speaker (API and cover art on port 80); there is nothing else to protect.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key><string>en</string>
    <key>CFBundleExecutable</key><string>KEF Now</string>
    <key>CFBundleIdentifier</key><string>com.fvoska.kefnow</string>
    <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
    <key>CFBundleName</key><string>KEF Now</string>
    <key>CFBundleDisplayName</key><string>KEF Now</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>0.1.0</string>
    <key>CFBundleVersion</key><string>1</string>
    <key>LSMinimumSystemVersion</key><string>14.0</string>
    <key>LSUIElement</key><true/>
    <key>NSHighResolutionCapable</key><true/>
    <key>NSPrincipalClass</key><string>NSApplication</string>
    <key>NSLocalNetworkUsageDescription</key>
    <string>KEF Now talks to your KEF speaker on the local network to show what is playing and control volume.</string>
    <key>NSBonjourServices</key>
    <array>
        <string>_airplay._tcp</string>
    </array>
    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsArbitraryLoads</key><true/>
        <key>NSAllowsLocalNetworking</key><true/>
    </dict>
</dict>
</plist>
```

`scripts/bundle.sh` (make executable with `chmod +x`):

```bash
#!/bin/bash
# Builds the release binary and wraps it into build/KEF Now.app (ad-hoc signed).
set -euo pipefail
cd "$(dirname "$0")/.."

swift build -c release --product KefNow

APP="build/KEF Now.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp ".build/release/KefNow" "$APP/Contents/MacOS/KEF Now"
cp "Support/Info.plist" "$APP/Contents/Info.plist"
printf 'APPL????' > "$APP/Contents/PkgInfo"
codesign --force --sign - "$APP"

echo "Built: $PWD/$APP"
echo "Run:   open \"$PWD/$APP\""
```

`apps/macos/README.md`:

````markdown
# KEF Now (macOS menu bar app)

Shows what the KEF LSX II LT is playing and controls transport, volume and
mute through the speaker's local HTTP API. Design:
`../../docs/superpowers/specs/2026-09-11-kef-now-menubar-design.md`.

## Build and run

```bash
swift test                 # KefKit unit tests
./scripts/bundle.sh        # → build/KEF Now.app
open "build/KEF Now.app"
```

First launch shows a setup screen that searches the network for KEF
speakers and also accepts a manual IP address. Change the speaker later via
the gear in the widget. The address is stored in `UserDefaults` under
`kefHost`; `defaults delete com.fvoska.kefnow kefHost` brings the setup
screen back.

## Layout

- `Sources/KefKit` — API client, models, event loop, `SpeakerStore` (no UI)
- `Sources/KefNow` — SwiftUI `MenuBarExtra` app
- `Tests/KefKitTests` — unit tests with fixtures captured from the speaker
- `Support/Info.plist`, `scripts/bundle.sh` — app bundle packaging
````

- [ ] **Step 4: Build, test, bundle, and launch**

Run:

```bash
cd apps/macos && swift test 2>&1 | tail -3 && chmod +x scripts/bundle.sh && ./scripts/bundle.sh && open "build/KEF Now.app"
```

Expected: tests still `0 failures`; a speaker icon appears in the menu bar with no Dock icon. On first launch (no `kefHost` yet) clicking it shows the setup screen with the manual address field; enter `192.168.1.22` and press Connect. The header then shows a green dot and "KEF LSX II LT", the gear toggles the address field, "Test" prints `OK: KEF LSX II LT`. Quit with the power button. Relaunch: the widget opens directly (host persisted).

- [ ] **Step 5: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): add KEF Now menu bar shell, settings, and app bundle script"
```

---

### Task 7: Now playing, transport, and volume views

**Files:**
- Create: `apps/macos/Sources/KefNow/NowPlayingView.swift`
- Create: `apps/macos/Sources/KefNow/TransportView.swift`
- Create: `apps/macos/Sources/KefNow/VolumeView.swift`
- Modify: `apps/macos/Sources/KefNow/RootView.swift` (replace the `// TASK 7` marker)

**Interfaces:**
- Consumes: `SpeakerStore` state and actions from Task 5.

- [ ] **Step 1: Create the now-playing view**

`Sources/KefNow/NowPlayingView.swift`:

```swift
import SwiftUI
import KefKit

struct NowPlayingView: View {
    let store: SpeakerStore

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                cover
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.headline)
                        .font(.title3.weight(.semibold))
                        .lineLimit(2)
                    if let artist = store.nowPlaying.artist {
                        Text(artist).lineLimit(1)
                    }
                    if let album = store.nowPlaying.album {
                        Text(album).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Text(store.sourceLine)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            if store.nowPlaying.durationMs > 0 {
                let total = store.nowPlaying.durationMs
                let elapsed = min(store.playTimeMs, total)
                ProgressView(value: Double(elapsed), total: Double(total))
                HStack {
                    Text(Self.format(ms: elapsed))
                    Spacer()
                    Text(Self.format(ms: total))
                }
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder
    private var cover: some View {
        AsyncImage(url: store.nowPlaying.coverURL) { phase in
            if let image = phase.image {
                image.resizable().aspectRatio(contentMode: .fill)
            } else {
                ZStack {
                    Color.secondary.opacity(0.15)
                    Image(systemName: "music.note").font(.title2).foregroundStyle(.secondary)
                }
            }
        }
        .frame(width: 72, height: 72)
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    static func format(ms: Int) -> String {
        let seconds = max(ms, 0) / 1000
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}
```

- [ ] **Step 2: Create the transport view**

`Sources/KefNow/TransportView.swift`:

```swift
import SwiftUI
import KefKit

struct TransportView: View {
    let store: SpeakerStore

    var body: some View {
        let transport = store.nowPlaying.transport
        VStack(spacing: 6) {
            HStack(spacing: 24) {
                Spacer()
                button("backward.fill", enabled: transport.previous) { await store.previous() }
                button(playPauseIcon, enabled: transport.playPause) { await store.playPause() }
                    .font(.title)
                button("forward.fill", enabled: transport.next) { await store.next() }
                Spacer()
            }
            .font(.title2)
            if let hint = transport.hint {
                Text(hint)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var playPauseIcon: String {
        store.nowPlaying.state == .playing ? "pause.fill" : "play.fill"
    }

    private func button(_ symbol: String, enabled: Bool, action: @escaping () async -> Void) -> some View {
        Button {
            Task { await action() }
        } label: {
            Image(systemName: symbol)
        }
        .buttonStyle(.borderless)
        .disabled(!enabled)
    }
}
```

- [ ] **Step 3: Create the volume view**

`Sources/KefNow/VolumeView.swift`:

```swift
import SwiftUI
import KefKit

struct VolumeView: View {
    let store: SpeakerStore

    var body: some View {
        HStack(spacing: 10) {
            Button {
                Task { await store.toggleMute() }
            } label: {
                Image(systemName: store.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .frame(width: 18)
            }
            .buttonStyle(.borderless)
            .help(store.isMuted ? "Unmute" : "Mute")

            Slider(
                value: Binding(
                    get: { Double(store.volume) },
                    set: { store.setVolume(Int($0.rounded())) }
                ),
                in: 0...Double(max(store.maxVolume, 1)),
                step: 1
            )

            Text("\(store.volume)")
                .font(.body.monospacedDigit())
                .frame(width: 30, alignment: .trailing)
        }
    }
}
```

- [ ] **Step 4: Wire the views into RootView**

In `Sources/KefNow/RootView.swift`, replace the line `// TASK 7: now playing, transport, volume` with:

```swift
            if store.isStandby {
                HStack {
                    Image(systemName: "moon.zzz")
                    Text("Speaker is in standby").foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
            } else {
                NowPlayingView(store: store)
                TransportView(store: store)
            }
            Divider()
            VolumeView(store: store)
                .disabled(store.isStandby)
```

- [ ] **Step 5: Build, bundle, and check visually**

Run: `cd apps/macos && swift build 2>&1 | tail -3 && ./scripts/bundle.sh && open "build/KEF Now.app"`
Expected: with Roon streaming over AirPlay the widget shows cover art, title, artist, album, "AirPlay · Wi-Fi", a moving progress bar, an enabled pause button with previous and next greyed out, and the slider at the speaker's current volume. Do not press transport or mute yet; that is Task 9.

- [ ] **Step 6: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): add now playing, transport, and volume views"
```

---

### Task 8: Speaker discovery and first-run setup

**Files:**
- Modify: `apps/macos/Sources/KefKit/Models.swift` (add `KefPath.modelName`)
- Create: `apps/macos/Sources/KefKit/SpeakerDiscovery.swift`
- Create: `apps/macos/Sources/KefNow/SpeakerPickerView.swift`
- Modify: `apps/macos/Sources/KefNow/SetupView.swift` (replace the `// TASK 8` marker)
- Modify: `apps/macos/Sources/KefNow/SettingsView.swift` (add the picker above the address field)
- Test: `apps/macos/Tests/KefKitTests/SpeakerDiscoveryTests.swift`

**Interfaces:**
- Consumes: `SpeakerAPI`, `KefClient`, `KefPath`, `FakeAPI` and `waitUntil` from the test target, `AppModel.connect(to:)` / `AppModel.host`.
- Produces: `public struct DiscoveredSpeaker: Identifiable, Equatable, Sendable { host, name, model; id == host }`; `public protocol SpeakerLocator: Sendable { func hosts() -> AsyncStream<String> }`; `public typealias SpeakerConfirmer = @Sendable (String) async -> DiscoveredSpeaker?`; `@MainActor @Observable public final class SpeakerDiscovery { speakers: [DiscoveredSpeaker]; isSearching: Bool; init(locator:confirm:); start(); stop(); static func confirm(host:api:) async -> DiscoveredSpeaker? }`; `public final class BonjourSpeakerLocator: SpeakerLocator`; view `SpeakerPickerView(discovery:currentHost:onPick:)`.

- [ ] **Step 1: Write the failing discovery tests**

`Tests/KefKitTests/SpeakerDiscoveryTests.swift`:

```swift
import XCTest
@testable import KefKit

private struct ScriptedLocator: SpeakerLocator {
    let candidates: [String]

    func hosts() -> AsyncStream<String> {
        AsyncStream { continuation in
            for host in candidates { continuation.yield(host) }
            continuation.finish()
        }
    }
}

private struct NeverEndingLocator: SpeakerLocator {
    func hosts() -> AsyncStream<String> {
        AsyncStream { _ in }
    }
}

@MainActor
final class SpeakerDiscoveryTests: XCTestCase {
    func testConfirmedHostsAreListedOnceAndSortedByName() async {
        let locator = ScriptedLocator(candidates: ["192.168.1.22", "192.168.1.50", "192.168.1.22", "192.168.1.9"])
        let discovery = SpeakerDiscovery(locator: locator) { host in
            switch host {
            case "192.168.1.22": return DiscoveredSpeaker(host: host, name: "Living room", model: "SP4077")
            case "192.168.1.9": return DiscoveredSpeaker(host: host, name: "Desk", model: "SP4077")
            default: return nil
            }
        }
        discovery.start()
        let finished = await waitUntil { !discovery.isSearching }
        XCTAssertTrue(finished)
        XCTAssertEqual(discovery.speakers.map(\.host), ["192.168.1.9", "192.168.1.22"])
        XCTAssertEqual(discovery.speakers.map(\.name), ["Desk", "Living room"])
    }

    func testIsSearchingWhileLocatorIsOpenAndStopEndsIt() async {
        let discovery = SpeakerDiscovery(locator: NeverEndingLocator()) { _ in nil }
        discovery.start()
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertTrue(discovery.isSearching)
        discovery.stop()
        XCTAssertFalse(discovery.isSearching)
    }

    func testStartIsIdempotentAndRestartAfterStopWorks() async {
        let discovery = SpeakerDiscovery(locator: ScriptedLocator(candidates: ["10.0.0.5"])) { host in
            DiscoveredSpeaker(host: host, name: "Office", model: "SP4077")
        }
        discovery.start()
        discovery.start()
        _ = await waitUntil { !discovery.isSearching }
        XCTAssertEqual(discovery.speakers.count, 1)
        discovery.stop()
        discovery.start()
        _ = await waitUntil { !discovery.isSearching }
        XCTAssertEqual(discovery.speakers.count, 1)
    }

    func testConfirmReadsNameAndModelOverAPI() async {
        let api = FakeAPI()
        api.getResponses = [
            KefPath.deviceName: .array([.object(["type": .string("string_"), "string_": .string("KEF LSX II LT")])]),
            KefPath.modelName: .array([.object(["type": .string("string_"), "string_": .string("SP4077")])]),
        ]
        let speaker = await SpeakerDiscovery.confirm(host: "192.168.1.22", api: api)
        XCTAssertEqual(speaker, DiscoveredSpeaker(host: "192.168.1.22", name: "KEF LSX II LT", model: "SP4077"))
    }

    func testConfirmReturnsNilWhenNameUnreadable() async {
        let api = FakeAPI()
        api.getErrors[KefPath.deviceName] = .transport("refused")
        let speaker = await SpeakerDiscovery.confirm(host: "192.168.1.77", api: api)
        XCTAssertNil(speaker)
    }

    func testConfirmFallsBackWhenModelMissing() async {
        let api = FakeAPI()
        api.getResponses = [
            KefPath.deviceName: .array([.object(["type": .string("string_"), "string_": .string("Kitchen")])]),
        ]
        api.getErrors[KefPath.modelName] = .invalidPath(KefPath.modelName)
        let speaker = await SpeakerDiscovery.confirm(host: "192.168.1.30", api: api)
        XCTAssertEqual(speaker, DiscoveredSpeaker(host: "192.168.1.30", name: "Kitchen", model: "KEF"))
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: compile error, `cannot find 'SpeakerDiscovery' in scope`.

- [ ] **Step 3: Add the model-name path**

In `Sources/KefKit/Models.swift`, inside `public enum KefPath`, add after `deviceName`:

```swift
    public static let modelName = "settings:/kef/host/modelName"
```

- [ ] **Step 4: Implement discovery**

`Sources/KefKit/SpeakerDiscovery.swift`:

```swift
import Foundation
import Network
import Observation

public struct DiscoveredSpeaker: Identifiable, Equatable, Sendable {
    public let host: String
    public let name: String
    public let model: String

    public var id: String { host }

    public init(host: String, name: String, model: String) {
        self.host = host
        self.name = name
        self.model = model
    }
}

/// Yields candidate IPv4 hosts that might be KEF speakers. Ends when the search ends.
public protocol SpeakerLocator: Sendable {
    func hosts() -> AsyncStream<String>
}

public typealias SpeakerConfirmer = @Sendable (String) async -> DiscoveredSpeaker?

/// Finds KEF speakers on the LAN: candidates from a locator, each confirmed over the HTTP API.
@MainActor
@Observable
public final class SpeakerDiscovery {
    public private(set) var speakers: [DiscoveredSpeaker] = []
    public private(set) var isSearching = false

    @ObservationIgnored private let locator: SpeakerLocator
    @ObservationIgnored private let confirmer: SpeakerConfirmer
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var generation = 0

    public init(locator: SpeakerLocator = BonjourSpeakerLocator(),
                confirm: @escaping SpeakerConfirmer = { host in
                    await SpeakerDiscovery.confirm(host: host, api: KefClient(host: host))
                }) {
        self.locator = locator
        self.confirmer = confirm
    }

    public func start() {
        guard task == nil else { return }
        generation += 1
        let myGeneration = generation
        isSearching = true
        task = Task { [weak self] in
            guard let self else { return }
            for await host in self.locator.hosts() {
                if Task.isCancelled { break }
                if self.speakers.contains(where: { $0.host == host }) { continue }
                guard let speaker = await self.confirmer(host) else { continue }
                if self.generation == myGeneration, !self.speakers.contains(where: { $0.host == speaker.host }) {
                    self.speakers.append(speaker)
                    self.speakers.sort { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
                }
            }
            if self.generation == myGeneration {
                self.isSearching = false
                self.task = nil
            }
        }
    }

    public func stop() {
        task?.cancel()
        task = nil
        isSearching = false
    }

    /// Reads name and model over the HTTP API. nil when the host does not answer as a KEF speaker.
    public static func confirm(host: String, api: SpeakerAPI) async -> DiscoveredSpeaker? {
        guard let name = (try? await api.getData(path: KefPath.deviceName))?[0]["string_"].stringValue else {
            return nil
        }
        let model = (try? await api.getData(path: KefPath.modelName))?[0]["string_"].stringValue ?? "KEF"
        return DiscoveredSpeaker(host: host, name: name, model: model)
    }
}

/// Browses `_airplay._tcp`, keeps services whose TXT says `manufacturer=KEF`, and
/// resolves each to the peer's IPv4 address with a short TCP connection.
public final class BonjourSpeakerLocator: SpeakerLocator {
    public init() {}

    public func hosts() -> AsyncStream<String> {
        AsyncStream { continuation in
            let queue = DispatchQueue(label: "com.fvoska.kefnow.discovery")
            let parameters = NWParameters.tcp
            parameters.includePeerToPeer = true
            let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_airplay._tcp", domain: nil), using: parameters)
            var resolving = Set<String>() // service names in flight; touched only on `queue`

            browser.browseResultsChangedHandler = { results, _ in
                for result in results {
                    guard case .bonjour(let txt) = result.metadata,
                          txt.dictionary["manufacturer"]?.caseInsensitiveCompare("KEF") == .orderedSame,
                          case .service(let name, _, _, _) = result.endpoint,
                          !resolving.contains(name) else { continue }
                    resolving.insert(name)
                    Self.resolveIPv4(of: result.endpoint, on: queue) { host in
                        if let host { continuation.yield(host) }
                    }
                }
            }
            browser.stateUpdateHandler = { state in
                if case .failed = state { continuation.finish() }
            }
            browser.start(queue: queue)
            continuation.onTermination = { _ in browser.cancel() }
        }
    }

    private static func resolveIPv4(of endpoint: NWEndpoint, on queue: DispatchQueue,
                                    completion: @escaping (String?) -> Void) {
        let connection = NWConnection(to: endpoint, using: .tcp)
        var finished = false
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready:
                guard !finished else { return }
                finished = true
                if case .hostPort(let host, _)? = connection.currentPath?.remoteEndpoint,
                   case .ipv4(let address) = host {
                    completion(address.debugDescription)
                } else {
                    completion(nil)
                }
                connection.cancel()
            case .failed, .cancelled:
                guard !finished else { return }
                finished = true
                completion(nil)
            default:
                break
            }
        }
        connection.start(queue: queue)
    }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd apps/macos && swift test 2>&1 | tail -20`
Expected: `Executed 46 tests, with 0 failures`.

- [ ] **Step 6: Add the picker view and wire it into setup and settings**

`Sources/KefNow/SpeakerPickerView.swift`:

```swift
import SwiftUI
import KefKit

/// Discovered KEF speakers with a "Use" button each. Starts searching when shown.
struct SpeakerPickerView: View {
    let discovery: SpeakerDiscovery
    let currentHost: String?
    let onPick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(discovery.speakers) { speaker in
                HStack(spacing: 8) {
                    Image(systemName: "hifispeaker.2")
                        .foregroundStyle(.secondary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(speaker.name)
                        Text("\(speaker.model) · \(speaker.host)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if speaker.host == currentHost {
                        Image(systemName: "checkmark")
                            .foregroundStyle(.secondary)
                    } else {
                        Button("Use") { onPick(speaker.host) }
                    }
                }
            }
            if discovery.isSearching {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.small)
                    Text(discovery.speakers.isEmpty ? "Searching for speakers…" : "Still searching…")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            } else if discovery.speakers.isEmpty {
                Text("No speakers found. Enter the address below.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .onAppear { discovery.start() }
        .onDisappear { discovery.stop() }
    }
}
```

In `Sources/KefNow/SetupView.swift`, add the state property after `@State private var manualHost: String = ""`:

```swift
    @State private var discovery = SpeakerDiscovery()
```

and replace the line `// TASK 8: discovered speakers` with:

```swift
            SpeakerPickerView(discovery: discovery, currentHost: nil) { host in
                model.connect(to: host)
            }
            Divider()
```

In `Sources/KefNow/SettingsView.swift`, add after `@State private var testResult: String?`:

```swift
    @State private var discovery = SpeakerDiscovery()
```

and insert as the first child of the outer `VStack`, before `Text("Speaker address")`:

```swift
            SpeakerPickerView(discovery: discovery, currentHost: model.host) { host in
                model.host = host
                draftHost = host
                testResult = nil
            }
            Divider()
```

- [ ] **Step 7: Build, bundle, and check the first-run flow**

Run:

```bash
cd apps/macos && swift test 2>&1 | tail -3 && ./scripts/bundle.sh && defaults delete com.fvoska.kefnow kefHost 2>/dev/null; open "build/KEF Now.app"
```

Expected: the setup screen shows "Searching for speakers…", then within a few seconds a row "KEF LSX II LT / SP4077 · 192.168.1.22" with a Use button. macOS may ask once to allow local network access; accept. Use connects and the widget appears. Open the gear: the same speaker is listed with a checkmark.

- [ ] **Step 8: Commit**

```bash
git add apps/macos
git commit -m "feat(macos): discover KEF speakers over Bonjour with first-run setup and picker"
```

---

### Task 9: Acceptance against the speaker, verify the two unverified writes

This task needs the user present: it pauses music and toggles mute. Say so before starting each check.

**Files:**
- Modify: `docs/capture/findings.md` (append a session entry above the marker line)
- Possibly modify: `apps/macos/Sources/KefKit/SpeakerStore.swift` if a write shape turns out different

- [ ] **Step 1: Run the observation tool alongside the app**

In one terminal at the repo root (needs `.env` with `KEF_IP=192.168.1.22`):

```bash
source .venv/bin/activate 2>/dev/null; python tools/watch.py player:volume
```

Launch `open "apps/macos/build/KEF Now.app"`.

- [ ] **Step 2: Check sync in both directions**

1. Press volume up on the IR remote twice. Expected: slider and number move within 1 s, and `watch.py` prints the same values.
2. Drag the slider to a new value. Expected: `watch.py` prints one or two intermediate values and the final one; the KEF Connect app shows the same number.
3. Change volume in the KEF Connect app. Expected: slider follows.

- [ ] **Step 3: Verify the mute write**

Click the mute button. Expected: sound stops, icon changes to `speaker.slash.fill`, KEF Connect shows muted. Click again to unmute. If the speaker returns an error, read `lastError` in the widget and probe alternatives read-only first:

```bash
curl -s "http://192.168.1.22/api/getData?path=settings:/mediaPlayer/mute&roles=@all"
```

- [ ] **Step 4: Verify the transport write on AirPlay and Google Cast**

With Roon on AirPlay: previous and next must be greyed out. Click pause: music stops, the speaker should report a non-playing `state`, the play/pause button greys out, and the caption "Paused. Resume from the AirPlay source." appears. Resume from Roon: the caption disappears and pause is enabled again. Record the exact `state` value the speaker reports while paused (`curl -s "http://192.168.1.22/api/getData?path=player:player/data&roles=value"`); if it is not `paused`, add it to `PlaybackState` and re-run `swift test`.

Then switch Roon to Google Cast: the widget falls back to "Casting Roon" with placeholder art and no progress bar, and all three buttons are enabled. Click pause, play, next, previous. Expected: all four act on Roon. If the speaker rejects the write shape, try the read-only probe of `player:player/control` with `roles=@all` and adjust `write(...)` in `SpeakerStore` accordingly, then re-run `swift test`.

- [ ] **Step 5: Verify reconnect**

Unplug the speaker's Ethernet (or block it) for 20 s. Expected: amber dot, values frozen; on reconnect, green dot and state refreshed, no restart needed.

- [ ] **Step 6: Record the session**

Insert above `<!-- Append new sessions above this line -->` in `docs/capture/findings.md`:

```markdown
## 2026-09-11 — KEF Now acceptance (curl + app, no mitmproxy)

- Flow file: none (direct API exercise)
- App version: KEF Connect (for cross-checking values only)
- Firmware: 2.1.86 (`settings:/version` → `2.1.86.0xdc74e88`, `settings:/releasetext` → `LSXIILT_V2186`), model `SP4077`

### New paths

- `settings:/mediaPlayer/mute` — RW bool envelope; write verified: <result>
- `settings:/kef/play/physicalSource` — R, `{"type":"kefPhysicalSource","kefPhysicalSource":"wifi"}`
- `settings:/kef/host/volumeStep` — R, `i16_` 2
- `settings:/kef/host/volumeLimit` — R, `bool_`
- `settings:/releasetext` — R, firmware release string
- `player:player/data/playTime` — R, `i64_` ms; event every ~1 s while playing
- `/api/event/modifyQueue` + `/api/event/pollQueue` — event queue, see `docs/api/events.md`

### Confirmed-as-claimed paths

- `player:volume` — RW; `POST /api/setData` JSON body works, response `true`
- `player:player/data` — R; shapes for AirPlay and Google Cast in `docs/api/paths/player-player-data.md`
- `player:player/control` — W, role `activate`, `{"control":"pause"|"next"|"previous"}`: <result per source>
- `settings:/kef/host/maximumVolume`, `settings:/deviceName`, `settings:/version`, `settings:/kef/host/modelName`, `settings:/kef/host/speakerStatus` — R as claimed

### Surprises / quirks

- `player:source`, `player:mute`, `settings:/kef/play/physical/source`, `settings:/kef/host/standbyTime` do not exist on this firmware (HTTP 500 `invalidPath`).
- Value envelopes are scalars (`"i32_":30`), not arrays.
- Google Cast from Roon carries no track metadata, only `serviceNameOverride: "Casting Roon"`; AirPlay carries title/artist/album/cover.
- Own `setData` writes echo back as events: <yes/no>
```

Fill in every `<result>` with what was observed.

- [ ] **Step 7: Commit**

```bash
git add docs/capture/findings.md apps/macos
git commit -m "docs: record KEF Now acceptance session against LSX II LT 2.1.86"
```

---

### Task 10: Bring the API knowledgebase and probe client in line with observations

**Files:**
- Modify: `docs/api/endpoints.md` (index table)
- Modify: `docs/api/overview.md` (`setData` section)
- Create: `docs/api/events.md`
- Create: `docs/api/paths/player-player-data.md`
- Modify: `tools/kef.py` (`set_data`, `wrap`)
- Modify: `README.md` (link the app)

- [ ] **Step 1: Update the endpoint index**

In `docs/api/endpoints.md`, replace the rows for these paths and add the new ones. Resulting rows (keep the rest of the table as is):

```markdown
| `player:volume`                               | RW  | Volume 0–maximumVolume           | verified | pkc, ha    | [link](paths/player-volume.md) |
| `player:mute`                                 | —   | Does not exist                   | broken   | pkc        | — |
| `player:source`                               | —   | Does not exist                   | broken   | pkc        | — |
| `player:player/data`                          | R   | Now playing record               | verified | pkc        | [link](paths/player-player-data.md) |
| `player:player/data/playTime`                 | R   | Playback position (ms)           | verified | ha         | — |
| `player:player/control`                       | W   | Transport (role `activate`)      | verified | pkc        | — |
| `settings:/mediaPlayer/mute`                  | RW  | Mute (bool envelope)             | verified | pkc        | — |
| `settings:/deviceName`                        | R   | Speaker name                     | verified | pkc        | — |
| `settings:/kef/host/speakerStatus`            | R   | powerOn / standby                | verified | ha         | — |
| `settings:/kef/host/maximumVolume`            | R   | Volume cap                       | verified | ha         | — |
| `settings:/kef/host/volumeStep`               | R   | Remote step size (i16_)          | verified | pkc        | — |
| `settings:/kef/host/volumeLimit`              | R   | Volume limit enabled (bool)      | verified | pkc        | — |
| `settings:/kef/host/standbyTime`              | —   | Does not exist                   | broken   | pkc        | — |
| `settings:/kef/host/modelName`                | R   | Model identifier (SP4077)        | verified | pkc        | — |
| `settings:/kef/play/physicalSource`           | RW  | Active input (kefPhysicalSource) | verified | pkc        | — |
| `settings:/kef/play/physical/source`          | —   | Does not exist                   | broken   | ha         | — |
| `settings:/kef/play/physical/inputSource`     | —   | Does not exist                   | broken   | pkc        | — |
| `settings:/version`                           | R   | Firmware version                 | verified | kefctl     | — |
| `settings:/releasetext`                       | R   | Firmware release string          | verified | probe      | — |
| `network:info`                                | R   | Network status object            | verified | pkc        | — |
```

Adjust `player:player/control` and `settings:/mediaPlayer/mute` status to whatever Task 9 observed. Add a line under "Cross-referenced sources": `- \`probe\` — found by probing this speaker directly (see docs/capture/findings.md)`.

- [ ] **Step 2: Rewrite the `setData` section of the overview**

Replace the `## \`setData\` request shape` section in `docs/api/overview.md` (from that heading up to `## The value-type envelope`) with:

````markdown
## `setData` request shape

**Observed** (LSX II LT firmware 2.1.86, 2026-09-11): JSON body on POST.

```
POST /api/setData HTTP/1.1
Content-Type: application/json

{"path":"player:volume","roles":"value","value":{"type":"i32_","i32_":30}}
```

Response body: `true`. Envelope values are scalars, not arrays
(`"i32_":30`). Transport commands use `"roles":"activate"` and a bare
`{"control":"pause"}` value on `player:player/control`.

The API is also served on `https://<ip>:4430` with a self-signed KEF
certificate; both ports answered identically on this firmware.

````

- [ ] **Step 3: Document the event queue**

`docs/api/events.md`:

````markdown
# Event queue (`/api/event/*`)

**Observed** on LSX II LT firmware 2.1.86, 2026-09-11.

## Subscribe

```
POST /api/event/modifyQueue
Content-Type: application/json

{"subscribe":[{"path":"player:volume","type":"itemWithValue"},
              {"path":"player:player/data","type":"itemWithValue"}],
 "unsubscribe":[]}
```

Response: a JSON string holding the queue id **with braces**, e.g.
`"{eb808ddc-3d52-4382-93e1-cbd6652d74b8}"`. Pass it verbatim.

## Poll

```
GET /api/event/pollQueue?queueId={eb808ddc-...}&timeout=10
```

Blocks up to `timeout` seconds, then returns an array (possibly empty):

```json
[{"itemType":"update","itemValue":{"i64_":59172,"type":"i64_"},
  "path":"player:player/data/playTime","rowsEvents":[]}]
```

`itemValue` has the same shape as the element inside the `getData` array
for that path. `player:player/data/playTime` fires about once per second
while playing.

## Lifetime

pykefcontrol recreates the queue when more than 50 s pass between polls.
Treat any non-200 response or decode failure as "queue lost": subscribe
again and refetch every path.

## Open

- Whether our own `setData` writes echo back as events: see
  `docs/capture/findings.md`, 2026-09-11 session.
````

- [ ] **Step 4: Add the now-playing path card**

`docs/api/paths/player-player-data.md`:

````markdown
# `player:player/data`

## Path

`player:player/data` — the now-playing record: play state, service, track metadata, available controls.

## Methods

- `GET /api/getData?path=player:player/data&roles=value` — read
- Also delivered via the event queue (`docs/api/events.md`) as `itemValue`.

## Response shape

AirPlay (Roon → AirPlay), **observed 2026-09-11**:

```json
[{"status":{"duration":219000},"state":"playing","trackRoles":{"title":"Dr. Music","mediaData":{"activeResource":{"bitsPerSample":32,"sampleFrequency":44100,"duration":219000,"nrAudioChannels":2},"metaData":{"album":"Extraterrestrial Live","artist":"Blue Öyster Cult"}},"icon":"http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e"},"mediaRoles":{"title":"AirPlay","mediaData":{"metaData":{"live":true,"serviceID":"airplay"}}}}]
```

Google Cast (Roon → Chromecast), **observed 2026-09-11**:

```json
[{"controls":{"pause":true,"next_":true,"playMode":{},"previous":true},"status":{"duration":0},"state":"playing","trackRoles":{"mediaData":{"metaData":{"externalAppName":"Roon","serviceNameOverride":"Casting Roon"}}},"mediaRoles":{"title":"Google Cast","mediaData":{"metaData":{"serviceID":"googlecast"}}}}]
```

## Behaviour

- Every field is optional. AirPlay carries title/artist/album/cover but no
  `controls`; Google Cast carries `controls` but no track metadata.
- `status.duration` and `playTime` are milliseconds; `duration` is `0`
  when unknown.
- `trackRoles.icon` is a plain-HTTP JPEG served by the speaker on port 80.
- `state` values seen: `playing`. Others (`paused`, `stopped`) unverified.

## Source

- pykefcontrol (`get_song_information`), confirmed by direct probe.

## Last verified

- Firmware: 2.1.86 (`LSXIILT_V2186`)
- Speaker model: KEF LSX II LT (SP4077)
- Date: 2026-09-11
````

- [ ] **Step 5: Fix the Python probe client to match the observed write format**

In `tools/kef.py`, replace the body of `set_data` and the envelopes in `wrap`:

```python
def set_data(path: str, value: dict, role: str = "value", timeout: float = 5.0) -> Any:
    """POST /api/setData with a JSON body (observed on firmware 2.1.86).

    Body: {"path": <path>, "roles": <role>, "value": <envelope>}.
    The `value` arg must already be in the typed envelope shape — use
    `wrap()` to build it. Returns parsed JSON (the speaker answers `true`).
    """
    url = f"{_base()}/api/setData"
    r = requests.post(url, json={"path": path, "roles": role, "value": value}, timeout=timeout)
    r.raise_for_status()
    if not r.content:
        return None
    try:
        return r.json()
    except ValueError:
        return r.text
```

```python
    if isinstance(value, bool):
        return {"type": "bool_", "bool_": value}
    if isinstance(value, int):
        return {"type": "i32_", "i32_": value}
    if isinstance(value, str):
        return {"type": "string_", "string_": value}
```

Remove the now-unused `from urllib.parse import urlencode` import if nothing else uses it. Smoke test (no-op write of the current volume):

```bash
source .venv/bin/activate && python - <<'EOF'
import sys; sys.path.insert(0, "tools")
import kef
v = kef.get_data("player:volume")[0]["i32_"]
print("current", v, "->", kef.set_data("player:volume", kef.wrap(v)))
EOF
```

Expected: `current 30 -> True` (whatever the current volume is).

- [ ] **Step 6: Link the app from the README**

In the repo-root `README.md`, add under "Where to start reading":

```markdown
- **[apps/macos/](apps/macos/README.md)** — KEF Now, the macOS menu bar
  app (now playing, transport, volume) built on this API.
- **[docs/api/events.md](docs/api/events.md)** — the event queue used for
  real-time sync.
```

Also update the "Status" paragraph at the top to say the baseline run
happened on 2026-09-11 against firmware 2.1.86 and that verified paths are
marked in `docs/api/endpoints.md`.

- [ ] **Step 7: Commit**

```bash
git add docs/api README.md tools/kef.py
git commit -m "docs: mark observed LSX II LT paths, document event queue and now-playing shapes; fix probe setData body"
```

---

## Self-review notes

- Spec §2 paths → `KefPath` (Task 2), subscribed set in `EventLoop.subscribedPaths` (Task 4), applied in `SpeakerStore.apply` (Task 5).
- Spec §3 components → Tasks 1–7 one to one; `Info.plist` and `bundle.sh` in Task 6.
- Spec §4 data flow and echo suppression → Task 5 tests `testEchoOfOwnWriteIsIgnoredButOtherValuesApply`, `testExpiredEchoIsApplied`.
- Spec §5 error handling → connecting/reconnecting dot (Task 6), invalid path logged once (Task 5), write revert (Task 5), standby label (Task 7).
- Spec §6 manual acceptance → Task 8. Spec §7 docs → Task 9.
- Names used consistently: `SpeakerAPI`, `KefClient`, `PollItem`, `KefError`, `EventLoop`, `EventLoopEvent`, `SpeakerStore`, `AppModel`, `RootView`, `HeaderView`, `SettingsView`, `NowPlayingView`, `TransportView`, `VolumeView`, `KefPath`, `JSONValue.i32/boolEnvelope/control`.
