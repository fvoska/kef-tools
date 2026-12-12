# KEF Now for Windows — Plan 1 of 3: Core Libraries and Spikes

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port `KefKit` and `RoonKit` from Swift to two .NET 10 class libraries with their full test suites running on macOS, and run the four Windows spikes whose results gate the shell plan.

**Architecture:** `apps/windows/` holds a .NET solution. `KefKit` (speaker HTTP API, event loop, store) and `RoonKit` (SOOD, MOO, Roon session, store, resolver) mirror the Swift libraries file for file and contain no Windows API, so `dotnet test` runs on the Mac. Tests link the macOS JSON fixtures instead of copying them. Stores are single-threaded by contract: they are called on one thread and their `await` continuations return to that thread's `SynchronizationContext` (the WinUI dispatcher in the app, a single-thread test context in tests), which is the .NET equivalent of Swift's `@MainActor`. Plans 2 (WinUI shell) and 3 (hotkeys, HUD, packaging) build on these libraries after the spikes have run.

**Tech Stack:** .NET 10 SDK (`10.0.400` is installed on the Mac), C# 13, `net10.0` class libraries, xUnit, `CommunityToolkit.Mvvm` (`ObservableObject`), `System.Text.Json.Nodes`, `HttpClient`, `ClientWebSocket`, `UdpClient`, `System.Threading.Channels`.

**Spec:** `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` (sections 3, 3.1, 5, 7, 12, 13 and the spike list). The Swift sources under `apps/macos/Sources/KefKit` and `apps/macos/Sources/RoonKit` are the behavioural reference; each task names the Swift file it ports.

## Global Constraints

- Target framework monikers: `net10.0` for both libraries and both test projects. Nothing that starts with `net4` or `netcoreapp`, no `netstandard`. (Spec §3.1.)
- `global.json` pins the SDK to `10.0.x` with `rollForward: latestFeature`.
- No Windows API in `src/KefKit` or `src/RoonKit`. Anything platform-specific (Bonjour/DNS-SD locator, keyboard decoding, settings storage) is left to the app plan. (Spec §5.)
- Library NuGet dependencies: `CommunityToolkit.Mvvm` only. Test projects: `Microsoft.NET.Test.Sdk`, `xunit`, `xunit.runner.visualstudio`. (Spec §3.)
- File names mirror the Swift files: `JsonValue.cs` ↔ `JSONValue.swift`, `SpeakerStore.cs` ↔ `SpeakerStore.swift`, and so on. Public names keep the Swift names in C# casing (`SetVolume`, `ToggleMuteAsync`, `AcceptsVolumeWrites`).
- Constants, exactly: volume write coalescing 100 ms; echo TTL 2 s; input switch cooldown 2 s; poll timeout 10 s and HTTP timeout `timeout + 5` s for polls, 15 s for other requests; reconnect backoff 1, 2, 4, 8, 15, 15… s; Roon approval grace 1.5 s; MOO silence watchdog 45 s; SOOD discovery timeout 2 s, retry 10 s; cover art 300×300. (Spec §5.)
- Every JSON field from the speaker or the Core is optional; parsing never throws on a missing field. (Spec §5.)
- Roon extension identity: `extension_id = tech.voska.kefnow.<os>.<hostname>` with the hostname lower-cased and reduced to `[a-z0-9-]`, `display_name = "KEF Now (<hostname>)"`, `publisher = "Filip Voska"`, `email = "noreply@local"`, `required_services = ["com.roonlabs.transport:2"]`, `provided_services = ["com.roonlabs.ping:1"]`. (Spec §5.)
- MOO wire format: `MOO/1 <VERB> <name>\nRequest-Id: <n>\n[Content-Length: <n>\nContent-Type: application/json\n]\n<body>`; binary WebSocket frames out, text or binary in. SOOD: multicast `239.255.90.90:9003` and broadcast `255.255.255.255:9003`, service id `00720724-5143-4a9b-abac-0e50cba674bb`. (Roon spec §2.)
- Fixtures are linked from `apps/macos/Tests/KefKitTests/Fixtures` and `apps/macos/Tests/RoonKitTests/Fixtures`, never copied. A test asserts the link produced at least 7 (KefKit) and 1 (RoonKit) files.
- Commit after every task, message prefix `feat(windows):` / `test(windows):` / `build(windows):` / `docs:`, matching the repo's history. Run all `dotnet` commands from `apps/windows/`.
- Tasks 1–18 run on the Mac. Tasks 19–22 (spikes) need a Windows 11 machine and write only to the spec's "Spike results" section.

---

## File structure

```
apps/windows/
├── global.json
├── Directory.Build.props
├── KefNow.sln
├── README.md                                 # Task 18
├── src/KefKit/
│   ├── KefKit.csproj
│   ├── JsonValue.cs            # tolerant JSON tree over System.Text.Json.Nodes   (Task 2)
│   ├── Models.cs               # KefPath, PhysicalSource, NetworkMedium, VolumeLimits, SpeakerStatus,
│   │                           # PlaybackState, Controls, NowPlaying, TransportAvailability (Task 3)
│   ├── NowPlayingParser.cs     # (Task 4)
│   ├── SpeakerApi.cs           # PollItem, KefException, ISpeakerApi   (Task 5)
│   ├── KefClient.cs            # HttpClient implementation             (Task 5)
│   ├── EventLoop.cs            # subscribe → poll → events, backoff    (Task 6)
│   ├── SpeakerStore.cs         # ObservableObject; state, writes       (Tasks 7–8)
│   ├── SpeakerDiscovery.cs     # ISpeakerLocator, confirm, list        (Task 9)
│   ├── VolumeStep.cs           # (Task 10)
│   ├── ReEnableBudget.cs       # (Task 10)
│   └── MediaKey.cs             # MediaKey, MediaKeyPress only          (Task 10)
├── src/RoonKit/
│   ├── RoonKit.csproj
│   ├── Sood.cs                 # codec, RoonCoreEndpoint, IRoonCoreLocator, SoodLocator (Tasks 11, 18)
│   ├── MooMessage.cs           # framing + MooException               (Task 12)
│   ├── MooSocket.cs            # IMooSocket, WebSocketMooSocket        (Task 13)
│   ├── MooConnection.cs        # ids, routing, ping, watchdog          (Task 13)
│   ├── RoonModels.cs           # RoonCore, RoonZoneState, RoonNowPlaying, RoonZone, RoonZoneList (Task 14)
│   ├── RoonSession.cs          # RoonExtensionInfo, token stores, RoonEvent, RoonSession (Task 15)
│   ├── RoonStore.cs            # (Task 16)
│   └── PlaybackResolver.cs     # (Task 17)
├── tests/KefKit.Tests/
│   ├── KefKit.Tests.csproj     # links ../../../macos/Tests/KefKitTests/Fixtures/*.json
│   ├── Fixtures.cs             # Fixtures.Load(name), FixtureLinkTests
│   ├── SingleThreadContext.cs  # the test "main thread"                (Task 7)
│   ├── Wait.cs                 # Wait.Until(...)                       (Task 6)
│   ├── FakeApi.cs              # (Task 6)
│   ├── StubHttpHandler.cs      # (Task 5)
│   └── *Tests.cs               # one file per Swift test file
└── tests/RoonKit.Tests/
    ├── RoonKit.Tests.csproj    # links ../../../macos/Tests/RoonKitTests/Fixtures/*.json
    ├── Fixtures.cs
    ├── FakeMooSocket.cs        # (Task 13)
    ├── ScriptedCore.cs         # (Task 15)
    └── *Tests.cs
```

The Swift test files map one to one: `JSONValueTests.swift → JsonValueTests.cs`, `SpeakerStoreTests.swift → SpeakerStoreTests.cs`, and so on. Two Swift test groups are **not** ported because they test macOS-only code: `MediaKeyTests` (the `NSEvent` decoder) and `DottedQuadTests` (the Bonjour locator). Their Windows counterparts belong to Plan 2.

---

## Part A — Solution scaffold and KefKit.NET

### Task 1: Solution scaffold, KefKit project, test project with linked fixtures

**Files:**
- Create: `apps/windows/global.json`, `apps/windows/Directory.Build.props`, `apps/windows/KefNow.sln`
- Create: `apps/windows/src/KefKit/KefKit.csproj`
- Create: `apps/windows/tests/KefKit.Tests/KefKit.Tests.csproj`, `apps/windows/tests/KefKit.Tests/Fixtures.cs`, `apps/windows/tests/KefKit.Tests/FixtureLinkTests.cs`
- Modify: `.gitignore` (repo root)

**Interfaces:**
- Produces: `static byte[] Fixtures.Load(string name)` and `static string Fixtures.Text(string name)` in namespace `KefKit.Tests`, reading `<test output>/Fixtures/<name>.json`.

- [ ] **Step 1: Create the scaffold files**

`apps/windows/global.json`:
```json
{
  "sdk": { "version": "10.0.100", "rollForward": "latestFeature" }
}
```

`apps/windows/Directory.Build.props`:
```xml
<Project>
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <LangVersion>latest</LangVersion>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
    <RootNamespace>$(MSBuildProjectName)</RootNamespace>
  </PropertyGroup>
</Project>
```

`apps/windows/src/KefKit/KefKit.csproj`:
```xml
<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <PackageReference Include="CommunityToolkit.Mvvm" Version="8.*" />
  </ItemGroup>
</Project>
```

`apps/windows/tests/KefKit.Tests/KefKit.Tests.csproj`:
```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <IsPackable>false</IsPackable>
    <RootNamespace>KefKit.Tests</RootNamespace>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.*" />
    <PackageReference Include="xunit" Version="2.9.*" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.*" />
  </ItemGroup>
  <ItemGroup>
    <ProjectReference Include="../../src/KefKit/KefKit.csproj" />
  </ItemGroup>
  <ItemGroup>
    <!-- Linked, not copied: the macOS tests are the source of truth for these captures. -->
    <Content Include="../../../macos/Tests/KefKitTests/Fixtures/*.json"
             Link="Fixtures/%(Filename)%(Extension)"
             CopyToOutputDirectory="PreserveNewest" />
  </ItemGroup>
</Project>
```

Create the solution and add both projects:
```bash
cd apps/windows
dotnet new sln -n KefNow
dotnet sln add src/KefKit/KefKit.csproj tests/KefKit.Tests/KefKit.Tests.csproj
```

Append to the repo-root `.gitignore`:
```
# .NET build output for apps/windows
apps/windows/**/bin/
apps/windows/**/obj/
apps/windows/publish/
apps/windows/.vs/
```

- [ ] **Step 2: Write the fixture helper and the failing link test**

`apps/windows/tests/KefKit.Tests/Fixtures.cs`:
```csharp
namespace KefKit.Tests;

/// Reads the JSON captures linked from apps/macos/Tests/KefKitTests/Fixtures.
public static class Fixtures
{
    public static string Dir => Path.Combine(AppContext.BaseDirectory, "Fixtures");

    public static byte[] Load(string name)
    {
        var path = Path.Combine(Dir, name + ".json");
        if (!File.Exists(path))
            throw new FileNotFoundException($"fixture {name}.json is missing; is the link in KefKit.Tests.csproj intact?", path);
        return File.ReadAllBytes(path);
    }

    public static string Text(string name) => System.Text.Encoding.UTF8.GetString(Load(name));
}
```

`apps/windows/tests/KefKit.Tests/FixtureLinkTests.cs`:
```csharp
namespace KefKit.Tests;

public class FixtureLinkTests
{
    /// The MSBuild glob matches nothing, silently, if the macOS folder moves. This test is the alarm.
    [Fact]
    public void AllSevenKefKitFixturesAreLinked()
    {
        var names = Directory.GetFiles(Fixtures.Dir, "*.json").Select(Path.GetFileNameWithoutExtension).OrderBy(n => n).ToArray();
        Assert.Equal(new[] { "mute", "network-info-wired", "player-data-airplay", "player-data-googlecast",
                             "player-data-usb", "poll-events", "volume" }, names);
    }
}
```

- [ ] **Step 3: Run the test to verify it fails before the library has any code (it should pass the build but the point is to see the harness run)**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: 1 test, PASS (the link works). If it FAILS with `fixture ... missing`, the relative path in the `Content Include` is wrong: it must resolve from `apps/windows/tests/KefKit.Tests/` to `apps/macos/Tests/KefKitTests/Fixtures/`.

- [ ] **Step 4: Commit**

```bash
git add apps/windows .gitignore
git commit -m "build(windows): .NET 10 solution scaffold, KefKit library, test project with linked fixtures"
```

### Task 2: JsonValue

**Files:**
- Create: `apps/windows/src/KefKit/JsonValue.cs`
- Test: `apps/windows/tests/KefKit.Tests/JsonValueTests.cs`
- Ports: `apps/macos/Sources/KefKit/JSONValue.swift`, `Tests/KefKitTests/JSONValueTests.swift`

**Interfaces:**
- Produces: `public readonly struct JsonValue : IEquatable<JsonValue>` with `static JsonValue Parse(ReadOnlySpan<byte>)`, `static JsonValue Parse(string)`, `byte[] Encode()`, `string ToString()`, indexers `this[string]` and `this[int]` (return `JsonValue.Null`, never throw), `bool IsNull`, `bool IsArray`, `bool IsObject`, `string? StringValue`, `bool? BoolValue`, `long? IntValue`, `double? DoubleValue`, `IEnumerable<JsonValue> ArrayItems`, `IEnumerable<KeyValuePair<string, JsonValue>> ObjectEntries`, factories `Null`, `String(string)`, `Bool(bool)`, `Number(double)`, `Array(params JsonValue[])`, `Object(params (string Key, JsonValue Value)[])`, envelopes `I32(int)`, `BoolEnvelope(bool)`, `Control(string)`. Structural equality (`==`, `Equals`) that treats `30` parsed and `30` built as equal regardless of key order.

- [ ] **Step 1: Write the failing tests**

`apps/windows/tests/KefKit.Tests/JsonValueTests.cs`:
```csharp
namespace KefKit.Tests;

public class JsonValueTests
{
    [Fact]
    public void ParsesVolumeEnvelope()
    {
        var json = JsonValue.Parse(Fixtures.Load("volume"));
        Assert.Equal("i32_", json[0]["type"].StringValue);
        Assert.Equal(30, json[0]["i32_"].IntValue);
        Assert.True(json[0]["missing"].IsNull);
        Assert.True(json[5].IsNull);
    }

    [Fact]
    public void ParsesBoolAndString()
    {
        var json = JsonValue.Parse("""[{"type":"bool_","bool_":false},{"string_":"KEF LSX II LT"}]""");
        Assert.False(json[0]["bool_"].BoolValue);
        Assert.Null(json[0]["bool_"].IntValue);
        Assert.Equal("KEF LSX II LT", json[1]["string_"].StringValue);
    }

    [Fact]
    public void ParsesTopLevelStringFragment()
    {
        var json = JsonValue.Parse("\"{eb808ddc-3d52-4382-93e1-cbd6652d74b8}\"");
        Assert.Equal("{eb808ddc-3d52-4382-93e1-cbd6652d74b8}", json.StringValue);
    }

    [Fact]
    public void LargeIntegerRoundTrips()
    {
        var json = JsonValue.Parse("""{"i64_":1789111456295}""");
        Assert.Equal(1_789_111_456_295L, json["i64_"].IntValue);
    }

    [Fact]
    public void EncodesIntegralNumbersWithoutDecimalPoint()
    {
        var text = JsonValue.I32(30).ToString();
        Assert.Contains("\"i32_\":30", text);
        Assert.DoesNotContain("30.0", text);
    }

    [Fact]
    public void EnvelopeBuilders()
    {
        Assert.Equal(JsonValue.Object(("type", JsonValue.String("i32_")), ("i32_", JsonValue.Number(7))), JsonValue.I32(7));
        Assert.Equal(JsonValue.Object(("type", JsonValue.String("bool_")), ("bool_", JsonValue.Bool(true))), JsonValue.BoolEnvelope(true));
        Assert.Equal(JsonValue.Object(("control", JsonValue.String("pause"))), JsonValue.Control("pause"));
    }

    [Fact]
    public void EqualityBetweenParsedAndBuilt()
    {
        Assert.Equal(JsonValue.I32(30), JsonValue.Parse("""{"type":"i32_","i32_":30}"""));
        Assert.Equal(JsonValue.I32(30), JsonValue.Parse("""{"i32_":30,"type":"i32_"}"""));   // key order is irrelevant
        Assert.NotEqual(JsonValue.I32(30), JsonValue.I32(31));
        Assert.True(JsonValue.Parse("null").IsNull);
    }

    [Fact]
    public void ParseRejectsMalformedInput()
    {
        Assert.ThrowsAny<System.Text.Json.JsonException>(() => JsonValue.Parse("{not json"));
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS with `The type or namespace name 'JsonValue' could not be found`.

- [ ] **Step 3: Implement JsonValue**

`apps/windows/src/KefKit/JsonValue.cs`:
```csharp
using System.Text.Json;
using System.Text.Json.Nodes;
using StjValue = System.Text.Json.Nodes.JsonValue;

namespace KefKit;

/// A tolerant, dynamically typed JSON tree. Every accessor returns Null or null instead of
/// throwing, because the speaker omits fields freely. Port of JSONValue.swift.
public readonly struct JsonValue : IEquatable<JsonValue>
{
    private readonly JsonNode? _node;

    private JsonValue(JsonNode? node) => _node = node;

    public static readonly JsonValue Null = new(null);

    /// Throws System.Text.Json.JsonException on malformed input, as the Swift decoder does.
    public static JsonValue Parse(ReadOnlySpan<byte> utf8) => new(JsonNode.Parse(utf8));
    public static JsonValue Parse(string text) => new(JsonNode.Parse(text));

    public byte[] Encode() => _node is null ? "null"u8.ToArray() : JsonSerializer.SerializeToUtf8Bytes(_node);
    public override string ToString() => _node?.ToJsonString() ?? "null";

    public JsonValue this[string key] =>
        _node is JsonObject o && o.TryGetPropertyValue(key, out var v) ? new(v) : Null;

    public JsonValue this[int index] =>
        _node is JsonArray a && index >= 0 && index < a.Count ? new(a[index]) : Null;

    public bool IsNull => _node is null;
    public bool IsArray => _node is JsonArray;
    public bool IsObject => _node is JsonObject;

    public string? StringValue => _node is StjValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;

    public bool? BoolValue => _node is StjValue v ? v.GetValueKind() switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null,
    } : null;

    public double? DoubleValue => _node is StjValue v && TryNumber(v, out var d) ? d : null;

    /// Integral numbers only, within the range a double represents exactly (|x| < 9e15).
    public long? IntValue
    {
        get
        {
            if (_node is not StjValue v || !TryNumber(v, out var d)) return null;
            return d == Math.Round(d) && Math.Abs(d) < 9.0e15 ? (long)d : null;
        }
    }

    public IEnumerable<JsonValue> ArrayItems
    {
        get
        {
            if (_node is not JsonArray a) yield break;
            foreach (var item in a) yield return new(item);
        }
    }

    public IEnumerable<KeyValuePair<string, JsonValue>> ObjectEntries
    {
        get
        {
            if (_node is not JsonObject o) yield break;
            foreach (var (k, v) in o) yield return new(k, new(v));
        }
    }

    // MARK: Builders

    public static JsonValue String(string value) => new(StjValue.Create(value));
    public static JsonValue Bool(bool value) => new(StjValue.Create(value));

    /// Integral values are stored as long so they serialise without a decimal point.
    public static JsonValue Number(double value) =>
        value == Math.Round(value) && Math.Abs(value) < 9.0e15 ? new(StjValue.Create((long)value)) : new(StjValue.Create(value));

    public static JsonValue Array(params JsonValue[] items)
    {
        var a = new JsonArray();
        foreach (var item in items) a.Add(item.Detached());
        return new(a);
    }

    public static JsonValue Object(params (string Key, JsonValue Value)[] entries)
    {
        var o = new JsonObject();
        foreach (var (key, value) in entries) o[key] = value.Detached();
        return new(o);
    }

    // MARK: Speaker value envelopes

    public static JsonValue I32(int value) => Object(("type", String("i32_")), ("i32_", Number(value)));
    public static JsonValue BoolEnvelope(bool value) => Object(("type", String("bool_")), ("bool_", Bool(value)));
    public static JsonValue Control(string command) => Object(("control", String(command)));

    // MARK: Internals

    /// A JsonNode has one parent; clone before inserting into a new container.
    private JsonNode? Detached() => _node?.Parent is null ? _node : _node.DeepClone();

    private static bool TryNumber(StjValue v, out double d)
    {
        d = 0;
        if (v.GetValueKind() != JsonValueKind.Number) return false;
        if (v.TryGetValue<double>(out d)) return true;
        if (v.TryGetValue<long>(out var l)) { d = l; return true; }
        if (v.TryGetValue<int>(out var i)) { d = i; return true; }
        if (v.TryGetValue<decimal>(out var m)) { d = (double)m; return true; }
        return false;
    }

    public bool Equals(JsonValue other) => DeepEquals(_node, other._node);
    public override bool Equals(object? obj) => obj is JsonValue other && Equals(other);
    public override int GetHashCode() => _node?.GetValueKind().GetHashCode() ?? 0;
    public static bool operator ==(JsonValue a, JsonValue b) => a.Equals(b);
    public static bool operator !=(JsonValue a, JsonValue b) => !a.Equals(b);

    /// Structural: objects compare as key sets (order irrelevant), numbers numerically.
    private static bool DeepEquals(JsonNode? a, JsonNode? b)
    {
        if (a is null || b is null) return a is null && b is null;
        switch (a, b)
        {
            case (JsonObject oa, JsonObject ob):
                if (oa.Count != ob.Count) return false;
                foreach (var (key, value) in oa)
                    if (!ob.TryGetPropertyValue(key, out var otherValue) || !DeepEquals(value, otherValue)) return false;
                return true;
            case (JsonArray aa, JsonArray ab):
                if (aa.Count != ab.Count) return false;
                for (var i = 0; i < aa.Count; i++)
                    if (!DeepEquals(aa[i], ab[i])) return false;
                return true;
            case (StjValue va, StjValue vb):
                var kind = va.GetValueKind();
                if (kind != vb.GetValueKind()) return false;
                return kind switch
                {
                    JsonValueKind.String => va.GetValue<string>() == vb.GetValue<string>(),
                    JsonValueKind.Number => TryNumber(va, out var x) && TryNumber(vb, out var y) && x == y,
                    _ => true, // True, False, Null: kind equality is value equality
                };
            default:
                return false;
        }
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: 9 tests PASS. If `EqualityBetweenParsedAndBuilt` fails on the number comparison, `TryNumber` is not reaching the `long` branch for the built value: check that `Number()` stores integral values as `long`.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): JsonValue, the tolerant JSON tree the speaker and Roon parsers build on"
```

### Task 3: Models

**Files:**
- Create: `apps/windows/src/KefKit/Models.cs`
- Test: `apps/windows/tests/KefKit.Tests/ModelsTests.cs` (ports `VolumeLimitsTests.swift`, `NetworkMediumTests.swift`, the static parts of `SourceSelectionTests.swift`, and `testEnumsFromRawStrings` from `NowPlayingParserTests.swift`)
- Ports: `apps/macos/Sources/KefKit/Models.swift`

**Interfaces:**
- Produces:
  - `static class KefPath` with the eleven string constants from `Models.swift` (`Volume = "player:volume"`, `Mute = "settings:/mediaPlayer/mute"`, `MaximumVolume`, `VolumeStep`, `PhysicalSource = "settings:/kef/play/physicalSource"`, `SpeakerStatus = "settings:/kef/host/speakerStatus"`, `DeviceName = "settings:/deviceName"`, `ModelName`, `PlayerData = "player:player/data"`, `PlayTime = "player:player/data/playTime"`, `PlayerControl = "player:player/control"`, `NetworkInfo = "network:info"`).
  - `enum PhysicalSourceKind { Network, Bluetooth, Tv, Optical, Coaxial, Aux, Usb, Standby, Unknown }`
  - `readonly record struct PhysicalSource(string Raw)` with `static PhysicalSource Unknown`, `static IReadOnlyList<PhysicalSource> Selectable` (`wifi, bluetooth, tv, optical, usb`), `PhysicalSourceKind Kind`, `string DisplayName`, `bool IsSelectable`.
  - `enum NetworkMedium { Ethernet, Wifi, Unknown }`, `static class NetworkMediumParser { NetworkMedium From(JsonValue networkInfo) }`, extension `string DisplayName(this NetworkMedium)`.
  - `readonly record struct VolumeLimits(int? Min, int? Max)` with `static VolumeLimits None`, `bool IsActive`, `(int Lower, int Upper) Range(int hardMax)`, `int Clamp(int value, int hardMax)`.
  - `readonly record struct SpeakerStatus(SpeakerStatusKind Kind, string Raw)` with `enum SpeakerStatusKind { PowerOn, Standby, Unknown }`, `static PowerOn`, `static Standby`, `static SpeakerStatus From(string? raw)`, `static Unknown(string raw)`.
  - `readonly record struct PlaybackState(PlaybackStateKind Kind, string Raw)` with `enum PlaybackStateKind { Playing, Paused, Stopped, Unknown }`, statics `Playing`, `Paused`, `Stopped`, `From(string?)`, `Unknown(string)`.
  - `readonly record struct Controls(bool Pause, bool Next, bool Previous)`.
  - `readonly record struct TransportAvailability(bool Previous, bool Next, bool PlayPause, string? Hint = null)` with `static None`.
  - `sealed record NowPlaying` with init-only properties `PlaybackState State` (default `PlaybackState.Unknown("")`), `string? Title`, `string? Artist`, `string? Album`, `Uri? CoverUrl`, `int DurationMs`, `string? ServiceName`, `string? ServiceNameOverride`, `string? ServiceId`, `string? PlayLogicPath`, `Controls? Controls`; `static NowPlaying Empty`; `bool IsPhysicalInput` (`PlayLogicPath == "kef:/playlogic"`); `string Headline(PhysicalSource source)`; `TransportAvailability Transport`.

- [ ] **Step 1: Write the failing tests**

`apps/windows/tests/KefKit.Tests/ModelsTests.cs` — port every assertion of the four Swift files named above. The complete file:

```csharp
namespace KefKit.Tests;

public class VolumeLimitsTests
{
    [Fact]
    public void NoLimitsPassValuesThroughWithinHardRange()
    {
        Assert.False(VolumeLimits.None.IsActive);
        Assert.Equal((0, 100), VolumeLimits.None.Range(100));
        Assert.Equal(42, VolumeLimits.None.Clamp(42, 100));
    }

    [Fact]
    public void ClampsToMinAndMax()
    {
        var limits = new VolumeLimits(10, 60);
        Assert.True(limits.IsActive);
        Assert.Equal(10, limits.Clamp(3, 100));
        Assert.Equal(60, limits.Clamp(75, 100));
        Assert.Equal(30, limits.Clamp(30, 100));
    }

    [Fact]
    public void OneSidedLimits()
    {
        Assert.Equal((20, 100), new VolumeLimits(20, null).Range(100));
        Assert.Equal((0, 50), new VolumeLimits(null, 50).Range(100));
        Assert.Equal(50, new VolumeLimits(null, 50).Clamp(80, 100));
    }

    [Fact]
    public void InvertedOrOutOfRangeLimitsAreRepaired()
    {
        Assert.Equal((70, 70), new VolumeLimits(70, 30).Range(100));
        Assert.Equal((0, 100), new VolumeLimits(-5, 500).Range(100));
        Assert.Equal((60, 60), new VolumeLimits(90, null).Range(60));
    }
}

public class NetworkMediumTests
{
    [Fact]
    public void WiredUpIsEthernet()
    {
        var json = JsonValue.Parse(Fixtures.Load("network-info-wired"));
        Assert.Equal(NetworkMedium.Ethernet, NetworkMediumParser.From(json[0]));
    }

    [Fact]
    public void WirelessUpAndWiredDownIsWifi()
    {
        var json = JsonValue.Parse("""
        {"type":"networkInfo","networkInfo":{"state":"up",
          "wired":{"name":"eth0","state":"down","cableConnected":false},
          "wireless":{"name":"wlan0","state":"up","ssid":"Home"}}}
        """);
        Assert.Equal(NetworkMedium.Wifi, NetworkMediumParser.From(json));
    }

    [Fact]
    public void WiredWinsWhenBothUp()
    {
        var json = JsonValue.Parse("""{"type":"networkInfo","networkInfo":{"wired":{"state":"up"},"wireless":{"state":"up"}}}""");
        Assert.Equal(NetworkMedium.Ethernet, NetworkMediumParser.From(json));
    }

    [Fact]
    public void NeitherUpOrMissingIsUnknown()
    {
        var down = JsonValue.Parse("""{"networkInfo":{"wired":{"state":"down"},"wireless":{"state":"down"}}}""");
        Assert.Equal(NetworkMedium.Unknown, NetworkMediumParser.From(down));
        Assert.Equal(NetworkMedium.Unknown, NetworkMediumParser.From(JsonValue.Object()));
    }

    [Fact]
    public void DisplayNames()
    {
        Assert.Equal("Ethernet", NetworkMedium.Ethernet.DisplayName());
        Assert.Equal("Wi-Fi", NetworkMedium.Wifi.DisplayName());
        Assert.Equal("Network", NetworkMedium.Unknown.DisplayName());
    }
}

public class PhysicalSourceTests
{
    [Fact]
    public void SelectableListsTheInputsVerifiedOnTheLsxIiLt()
    {
        Assert.Equal(new[] { "wifi", "bluetooth", "tv", "optical", "usb" }, PhysicalSource.Selectable.Select(s => s.Raw));
    }

    [Fact]
    public void StandbyAndUnknownAreNotSelectable()
    {
        Assert.False(new PhysicalSource("standby").IsSelectable);
        Assert.False(PhysicalSource.Unknown.IsSelectable);
        Assert.False(new PhysicalSource("").IsSelectable);
        Assert.True(new PhysicalSource("coaxial").IsSelectable);
        Assert.True(new PhysicalSource("optical").IsSelectable);
    }

    [Fact]
    public void EnumsFromRawStrings()
    {
        Assert.Equal(SpeakerStatus.PowerOn, SpeakerStatus.From("powerOn"));
        Assert.Equal(SpeakerStatus.Standby, SpeakerStatus.From("standby"));
        Assert.Equal(SpeakerStatus.Unknown("weird"), SpeakerStatus.From("weird"));
        Assert.Equal(SpeakerStatus.Unknown(""), SpeakerStatus.From(null));
        Assert.Equal(PlaybackState.Stopped, PlaybackState.From("stopped"));
        Assert.Equal(PlaybackState.Unknown(""), PlaybackState.From(null));
        Assert.Equal("Network", new PhysicalSource("wifi").DisplayName);
        Assert.Equal("USB", new PhysicalSource("usb").DisplayName);
        // Both spellings: pykefcontrol's `optic` and the LSX II LT's `optical`.
        Assert.Equal(PhysicalSourceKind.Optical, new PhysicalSource("optic").Kind);
        Assert.Equal(PhysicalSourceKind.Optical, new PhysicalSource("optical").Kind);
        Assert.Equal("Optical", new PhysicalSource("optical").DisplayName);
        Assert.Equal(PhysicalSourceKind.Unknown, new PhysicalSource("weird").Kind);
        Assert.Equal("weird", new PhysicalSource("weird").DisplayName);
    }
}

public class NowPlayingModelTests
{
    [Fact]
    public void EmptyHeadlineFallsBackToSource()
    {
        Assert.Equal("Nothing playing", NowPlaying.Empty.Headline(new PhysicalSource("optic")));
        var playing = NowPlaying.Empty with { State = PlaybackState.Playing };
        Assert.Equal("Optical", playing.Headline(new PhysicalSource("optic")));
        Assert.Equal("someNewInput", playing.Headline(new PhysicalSource("someNewInput")));
        var physical = NowPlaying.Empty with { PlayLogicPath = "kef:/playlogic" };
        Assert.True(physical.IsPhysicalInput);
        Assert.Equal("USB input", physical.Headline(new PhysicalSource("usb")));
    }

    [Fact]
    public void AirPlayWithExplicitControlsUsesThem()
    {
        var np = NowPlaying.Empty with { State = PlaybackState.Paused, ServiceId = "airplay", Controls = new Controls(true, false, false) };
        Assert.Equal(new TransportAvailability(false, false, true), np.Transport);
    }

    [Fact]
    public void UnknownServiceWithoutControlsIsDisabled()
    {
        Assert.Equal(TransportAvailability.None, (NowPlaying.Empty with { State = PlaybackState.Playing }).Transport);
        Assert.Equal(TransportAvailability.None, (NowPlaying.Empty with { State = PlaybackState.Playing, ServiceId = "spotify" }).Transport);
        Assert.Equal(TransportAvailability.None, NowPlaying.Empty.Transport);
    }

    [Fact]
    public void AirPlayWithoutControlsAllowsPauseOnlyWhilePlaying()
    {
        var playing = NowPlaying.Empty with { State = PlaybackState.Playing, ServiceId = "airplay" };
        Assert.Equal(new TransportAvailability(false, false, true), playing.Transport);
        var paused = playing with { State = PlaybackState.Paused };
        Assert.Equal(new TransportAvailability(false, false, false, "Paused. Resume from the AirPlay source."), paused.Transport);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS on the missing types.

- [ ] **Step 3: Implement Models.cs**

Port `Models.swift` type by type. The shape that matters for later tasks:

```csharp
namespace KefKit;

public static class KefPath
{
    public const string Volume = "player:volume";
    public const string Mute = "settings:/mediaPlayer/mute";
    public const string MaximumVolume = "settings:/kef/host/maximumVolume";
    public const string VolumeStep = "settings:/kef/host/volumeStep";
    public const string PhysicalSource = "settings:/kef/play/physicalSource";
    public const string SpeakerStatus = "settings:/kef/host/speakerStatus";
    public const string DeviceName = "settings:/deviceName";
    public const string ModelName = "settings:/kef/host/modelName";
    public const string PlayerData = "player:player/data";
    public const string PlayTime = "player:player/data/playTime";
    public const string PlayerControl = "player:player/control";
    public const string NetworkInfo = "network:info";
}

public enum PhysicalSourceKind { Network, Bluetooth, Tv, Optical, Coaxial, Aux, Usb, Standby, Unknown }

/// Raw string wrapper, never an exhaustive enum (see Models.swift for the observed values).
public readonly record struct PhysicalSource(string Raw)
{
    public static readonly PhysicalSource Unknown = new("unknown");
    public static readonly IReadOnlyList<PhysicalSource> Selectable =
        new[] { "wifi", "bluetooth", "tv", "optical", "usb" }.Select(r => new PhysicalSource(r)).ToArray();

    public bool IsSelectable => Kind is not (PhysicalSourceKind.Standby or PhysicalSourceKind.Unknown);

    public PhysicalSourceKind Kind => Raw switch
    {
        "wifi" => PhysicalSourceKind.Network,
        "bluetooth" => PhysicalSourceKind.Bluetooth,
        "tv" => PhysicalSourceKind.Tv,
        "optic" or "optical" => PhysicalSourceKind.Optical,
        "coaxial" => PhysicalSourceKind.Coaxial,
        "analog" or "aux" => PhysicalSourceKind.Aux,
        "usb" => PhysicalSourceKind.Usb,
        "standby" => PhysicalSourceKind.Standby,
        _ => PhysicalSourceKind.Unknown,
    };

    public string DisplayName => Kind switch
    {
        PhysicalSourceKind.Network => "Network",
        PhysicalSourceKind.Bluetooth => "Bluetooth",
        PhysicalSourceKind.Tv => "HDMI",
        PhysicalSourceKind.Optical => "Optical",
        PhysicalSourceKind.Coaxial => "Coaxial",
        PhysicalSourceKind.Aux => "Aux",
        PhysicalSourceKind.Usb => "USB",
        PhysicalSourceKind.Standby => "Standby",
        _ => Raw,
    };
}

public enum NetworkMedium { Ethernet, Wifi, Unknown }

public static class NetworkMediumParser
{
    /// wired.state == "up" wins; then wireless; else Unknown (observed 2026-09-11).
    public static NetworkMedium From(JsonValue networkInfo)
    {
        var info = networkInfo["networkInfo"];
        if (info["wired"]["state"].StringValue == "up") return NetworkMedium.Ethernet;
        if (info["wireless"]["state"].StringValue == "up") return NetworkMedium.Wifi;
        return NetworkMedium.Unknown;
    }

    public static string DisplayName(this NetworkMedium medium) => medium switch
    {
        NetworkMedium.Ethernet => "Ethernet",
        NetworkMedium.Wifi => "Wi-Fi",
        _ => "Network",
    };
}

public readonly record struct VolumeLimits(int? Min, int? Max)
{
    public static readonly VolumeLimits None = new(null, null);
    public bool IsActive => Min is not null || Max is not null;

    public (int Lower, int Upper) Range(int hardMax)
    {
        var lower = Math.Max(0, Math.Min(Min ?? 0, hardMax));
        var upper = Math.Max(lower, Math.Min(Max ?? hardMax, hardMax));
        return (lower, upper);
    }

    public int Clamp(int value, int hardMax)
    {
        var (lower, upper) = Range(hardMax);
        return Math.Min(Math.Max(value, lower), upper);
    }
}

public enum SpeakerStatusKind { PowerOn, Standby, Unknown }

public readonly record struct SpeakerStatus(SpeakerStatusKind Kind, string Raw)
{
    public static readonly SpeakerStatus PowerOn = new(SpeakerStatusKind.PowerOn, "powerOn");
    public static readonly SpeakerStatus Standby = new(SpeakerStatusKind.Standby, "standby");
    public static SpeakerStatus Unknown(string raw) => new(SpeakerStatusKind.Unknown, raw);
    public static SpeakerStatus From(string? raw) => raw switch
    {
        "powerOn" => PowerOn,
        "standby" => Standby,
        _ => Unknown(raw ?? ""),
    };
}

public enum PlaybackStateKind { Playing, Paused, Stopped, Unknown }

public readonly record struct PlaybackState(PlaybackStateKind Kind, string Raw)
{
    public static readonly PlaybackState Playing = new(PlaybackStateKind.Playing, "playing");
    public static readonly PlaybackState Paused = new(PlaybackStateKind.Paused, "paused");
    public static readonly PlaybackState Stopped = new(PlaybackStateKind.Stopped, "stopped");
    public static PlaybackState Unknown(string raw) => new(PlaybackStateKind.Unknown, raw);
    public static PlaybackState From(string? raw) => raw switch
    {
        "playing" => Playing,
        "paused" => Paused,
        "stopped" => Stopped,
        _ => Unknown(raw ?? ""),
    };
}

public readonly record struct Controls(bool Pause, bool Next, bool Previous);

public readonly record struct TransportAvailability(bool Previous, bool Next, bool PlayPause, string? Hint = null)
{
    public static readonly TransportAvailability None = new(false, false, false);
}

public sealed record NowPlaying
{
    public PlaybackState State { get; init; } = PlaybackState.Unknown("");
    public string? Title { get; init; }
    public string? Artist { get; init; }
    public string? Album { get; init; }
    public Uri? CoverUrl { get; init; }
    public int DurationMs { get; init; }
    public string? ServiceName { get; init; }
    public string? ServiceNameOverride { get; init; }
    public string? ServiceId { get; init; }
    /// "kef:/playlogic" for the speaker's own inputs (USB, optical, HDMI…), observed 2026-09-11.
    public string? PlayLogicPath { get; init; }
    public Controls? Controls { get; init; }

    public static readonly NowPlaying Empty = new();

    public bool IsPhysicalInput => PlayLogicPath == "kef:/playlogic";

    /// title → serviceNameOverride → serviceName → the input name while it plays, else "Nothing playing".
    public string Headline(PhysicalSource source)
    {
        if (IsPhysicalInput) return $"{source.DisplayName} input";
        var known = Title ?? ServiceNameOverride ?? ServiceName;
        if (known is not null) return known;
        return State == PlaybackState.Playing ? source.DisplayName : "Nothing playing";
    }

    /// Mirrors the KEF Connect app: explicit controls win; AirPlay without controls allows
    /// pause only while playing and cannot resume; anything else without controls is disabled.
    public TransportAvailability Transport
    {
        get
        {
            if (Controls is { } c) return new TransportAvailability(c.Previous, c.Next, c.Pause);
            if (ServiceId == "airplay")
            {
                var playing = State == PlaybackState.Playing;
                return new TransportAvailability(false, false, playing, playing ? null : "Paused. Resume from the AirPlay source.");
            }
            return TransportAvailability.None;
        }
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: all tests PASS (9 from Task 2 plus 16 new).

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): speaker models — paths, sources, limits, status, now-playing, transport rule"
```

### Task 4: NowPlayingParser

**Files:**
- Create: `apps/windows/src/KefKit/NowPlayingParser.cs`
- Test: `apps/windows/tests/KefKit.Tests/NowPlayingParserTests.cs` (ports `NowPlayingParserTests.swift` minus `testEnumsFromRawStrings`, already in Task 3, plus the three fixture-based cases of `TransportAvailabilityTests.swift`)
- Ports: `apps/macos/Sources/KefKit/NowPlayingParser.swift`

**Interfaces:**
- Consumes: `JsonValue` (Task 2), `NowPlaying`, `Controls`, `PlaybackState` (Task 3).
- Produces: `static class NowPlayingParser { static NowPlaying Parse(JsonValue json) }` accepting the array-wrapped `getData` response or the bare object from an event.

- [ ] **Step 1: Write the failing tests**

```csharp
namespace KefKit.Tests;

public class NowPlayingParserTests
{
    private static NowPlaying Parse(string fixture) => NowPlayingParser.Parse(JsonValue.Parse(Fixtures.Load(fixture)));

    [Fact]
    public void AirPlayHasFullMetadataAndNoControls()
    {
        var np = Parse("player-data-airplay");
        Assert.Equal(PlaybackState.Playing, np.State);
        Assert.Equal("Dr. Music", np.Title);
        Assert.Equal("Blue Öyster Cult", np.Artist);
        Assert.Equal("Extraterrestrial Live", np.Album);
        Assert.Equal("http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e",
                     np.CoverUrl?.OriginalString);
        Assert.Equal(219_000, np.DurationMs);
        Assert.Equal("AirPlay", np.ServiceName);
        Assert.Equal("airplay", np.ServiceId);
        Assert.Null(np.Controls);
        Assert.Equal("Dr. Music", np.Headline(new PhysicalSource("wifi")));
        Assert.Equal(new TransportAvailability(false, false, true), np.Transport);
    }

    [Fact]
    public void GoogleCastHasControlsAndFallsBackToServiceNameOverride()
    {
        var np = Parse("player-data-googlecast");
        Assert.Equal(PlaybackState.Playing, np.State);
        Assert.Null(np.Title);
        Assert.Null(np.Artist);
        Assert.Null(np.CoverUrl);
        Assert.Equal(0, np.DurationMs);
        Assert.Equal("Google Cast", np.ServiceName);
        Assert.Equal("Casting Roon", np.ServiceNameOverride);
        Assert.Equal(new Controls(true, true, true), np.Controls);
        Assert.Equal("Casting Roon", np.Headline(new PhysicalSource("wifi")));
        Assert.Equal(new TransportAvailability(true, true, true), np.Transport);
    }

    [Fact]
    public void UsbInputIsPhysicalWithNoTransport()
    {
        var np = Parse("player-data-usb");
        Assert.True(np.IsPhysicalInput);
        Assert.Equal(PlaybackState.Playing, np.State);
        Assert.Equal("usb", np.ServiceId);
        Assert.Null(np.Artist);
        Assert.Equal(new Controls(false, false, false), np.Controls);
        Assert.Equal(TransportAvailability.None, np.Transport);
        Assert.Equal("USB input", np.Headline(new PhysicalSource("usb")));
        Assert.False(Parse("player-data-airplay").IsPhysicalInput);
    }

    [Fact]
    public void BareObjectFromEventIsAccepted()
    {
        var array = JsonValue.Parse(Fixtures.Load("player-data-airplay"));
        Assert.Equal(NowPlayingParser.Parse(array), NowPlayingParser.Parse(array[0]));
    }

    [Fact]
    public void EmptyObjectIsEmpty()
    {
        Assert.Equal(NowPlaying.Empty, NowPlayingParser.Parse(JsonValue.Object()));
    }

    [Fact]
    public void PartialControlsDefaultMissingFlagsToFalse()
    {
        var np = NowPlayingParser.Parse(JsonValue.Parse("""{"controls":{"pause":true},"state":"paused"}"""));
        Assert.Equal(PlaybackState.Paused, np.State);
        Assert.Equal(new Controls(true, false, false), np.Controls);
    }

    [Fact]
    public void AirPlayPausedDisablesEverythingAndHints()
    {
        var np = Parse("player-data-airplay") with { State = PlaybackState.Paused };
        Assert.Equal(new TransportAvailability(false, false, false, "Paused. Resume from the AirPlay source."), np.Transport);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS with `'NowPlayingParser' could not be found`.

- [ ] **Step 3: Implement the parser**

```csharp
namespace KefKit;

public static class NowPlayingParser
{
    /// Accepts the array-wrapped getData response or the bare object from an event.
    public static NowPlaying Parse(JsonValue json)
    {
        var obj = json.IsArray ? json[0] : json;
        var track = obj["trackRoles"];
        var trackMeta = track["mediaData"]["metaData"];
        var mediaMeta = obj["mediaRoles"]["mediaData"]["metaData"];

        Controls? controls = null;
        var rawControls = obj["controls"];
        if (rawControls.IsObject)
        {
            controls = new Controls(
                Pause: rawControls["pause"].BoolValue ?? false,
                Next: rawControls["next_"].BoolValue ?? false,
                Previous: rawControls["previous"].BoolValue ?? false);
        }

        var icon = track["icon"].StringValue;
        return new NowPlaying
        {
            State = PlaybackState.From(obj["state"].StringValue),
            Title = track["title"].StringValue,
            Artist = trackMeta["artist"].StringValue,
            Album = trackMeta["album"].StringValue,
            CoverUrl = icon is not null && Uri.TryCreate(icon, UriKind.Absolute, out var uri) ? uri : null,
            DurationMs = (int)(obj["status"]["duration"].IntValue ?? 0),
            ServiceName = obj["mediaRoles"]["title"].StringValue,
            ServiceNameOverride = trackMeta["serviceNameOverride"].StringValue,
            ServiceId = mediaMeta["serviceID"].StringValue,
            PlayLogicPath = trackMeta["playLogicPath"].StringValue ?? mediaMeta["playLogicPath"].StringValue,
            Controls = controls,
        };
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: all PASS. If `AirPlayHasFullMetadataAndNoControls` fails on the cover URL, compare `OriginalString`, not `AbsoluteUri`: `Uri` normalises the double slash in `/stream//tmp`.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): tolerant now-playing parser for player:player/data"
```

### Task 5: SpeakerApi and KefClient

**Files:**
- Create: `apps/windows/src/KefKit/SpeakerApi.cs`, `apps/windows/src/KefKit/KefClient.cs`
- Create: `apps/windows/tests/KefKit.Tests/StubHttpHandler.cs`
- Test: `apps/windows/tests/KefKit.Tests/KefClientTests.cs` (ports `KefClientTests.swift`)
- Ports: `SpeakerAPI.swift`, `KefClient.swift`, `StubURLProtocol.swift`

**Interfaces:**
- Produces:
  - `sealed record PollItem(string Path, string ItemType, JsonValue Value)`
  - `enum KefErrorKind { BadHost, Transport, Http, InvalidPath, Decode }`
  - `sealed class KefException : Exception` with `KefErrorKind Kind`, `string? Path`, `int Status`, `string Detail`, and factories `BadHost(string host)`, `Transport(string detail)`, `Http(int status, string body)`, `InvalidPath(string path)`, `Decode(string path, string detail)`.
  - `interface ISpeakerApi { Task<JsonValue> GetDataAsync(string path, CancellationToken ct = default); Task SetDataAsync(string path, string roles, JsonValue value, CancellationToken ct = default); Task<string> SubscribeAsync(IReadOnlyList<string> paths, CancellationToken ct = default); Task<IReadOnlyList<PollItem>> PollAsync(string queueId, int timeoutSeconds, CancellationToken ct = default); }`
  - `sealed class KefClient : ISpeakerApi` with `KefClient(string host, HttpMessageHandler? handler = null)`. Base address `http://<host>:80/`. Requests time out after 15 s, polls after `timeoutSeconds + 5`. Every failure surfaces as `KefException`: connection errors → `Transport`, non-2xx → `Http`, a 500 whose body contains `invalidPath` → `InvalidPath`, unparseable JSON → `Decode`, an unusable host → `BadHost` before any request is sent.
- Tests: `sealed class StubHttpHandler : HttpMessageHandler` with `Func<HttpRequestMessage, string, (int Status, string Body)>? Handler` (second argument is the captured request body), `List<(HttpRequestMessage Request, string Body, TimeSpan Timeout)> Requests`. A `null` handler or a thrown `HttpRequestException` simulates a transport failure.

- [ ] **Step 1: Write the stub handler and the failing tests**

`apps/windows/tests/KefKit.Tests/StubHttpHandler.cs`:
```csharp
namespace KefKit.Tests;

/// Answers KefClient's requests without a network. The body is read eagerly because
/// HttpClient disposes request content after sending.
public sealed class StubHttpHandler : HttpMessageHandler
{
    public Func<HttpRequestMessage, string, (int Status, string Body)>? Handler { get; set; }
    public List<(HttpRequestMessage Request, string Body)> Requests { get; } = new();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
        Requests.Add((request, body));
        if (Handler is null) throw new HttpRequestException("no handler: simulated connection failure");
        var (status, text) = Handler(request, body);
        return new HttpResponseMessage((System.Net.HttpStatusCode)status)
        {
            Content = new StringContent(text, System.Text.Encoding.UTF8, "application/json"),
        };
    }
}
```

`apps/windows/tests/KefKit.Tests/KefClientTests.cs`:
```csharp
using System.Web;

namespace KefKit.Tests;

public class KefClientTests
{
    private readonly StubHttpHandler _stub = new();
    private KefClient Client => new("192.168.1.22", _stub);

    private static string Query(HttpRequestMessage request, string name) =>
        HttpUtility.ParseQueryString(request.RequestUri!.Query)[name]!;

    [Fact]
    public async Task GetDataBuildsQueryAndReturnsArray()
    {
        _stub.Handler = (_, _) => (200, """[{"type":"i32_","i32_":30}]""");
        var json = await Client.GetDataAsync("player:volume");
        Assert.Equal(30, json[0]["i32_"].IntValue);
        var (req, _) = _stub.Requests[0];
        Assert.Equal(HttpMethod.Get, req.Method);
        Assert.Equal("192.168.1.22", req.RequestUri!.Host);
        Assert.Equal(80, req.RequestUri.Port);
        Assert.Equal("/api/getData", req.RequestUri.AbsolutePath);
        Assert.Equal("player:volume", Query(req, "path"));
        Assert.Equal("value", Query(req, "roles"));
    }

    [Fact]
    public async Task SetDataPostsJsonBody()
    {
        _stub.Handler = (_, _) => (200, "true");
        await Client.SetDataAsync("player:volume", "value", JsonValue.I32(45));
        var (req, body) = _stub.Requests[0];
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Equal("/api/setData", req.RequestUri!.AbsolutePath);
        Assert.Equal("application/json", req.Content!.Headers.ContentType!.MediaType);
        var json = JsonValue.Parse(body);
        Assert.Equal("player:volume", json["path"].StringValue);
        Assert.Equal("value", json["roles"].StringValue);
        Assert.Equal(JsonValue.I32(45), json["value"]);
    }

    [Fact]
    public async Task InvalidPathBecomesTypedError()
    {
        _stub.Handler = (_, _) => (500, """{"error":{"name":"CMAbstractWorker::invalidPath","message":"Node at path 'player:source' does not exist"}}""");
        var ex = await Assert.ThrowsAsync<KefException>(() => Client.GetDataAsync("player:source"));
        Assert.Equal(KefErrorKind.InvalidPath, ex.Kind);
        Assert.Equal("player:source", ex.Path);
    }

    [Fact]
    public async Task OtherHttpErrorsKeepStatusAndBody()
    {
        _stub.Handler = (_, _) => (503, "busy");
        var ex = await Assert.ThrowsAsync<KefException>(() => Client.GetDataAsync("player:volume"));
        Assert.Equal(KefErrorKind.Http, ex.Kind);
        Assert.Equal(503, ex.Status);
        Assert.Equal("busy", ex.Detail);
    }

    [Fact]
    public async Task TransportFailureIsWrapped()
    {
        _stub.Handler = null;
        var ex = await Assert.ThrowsAsync<KefException>(() => Client.GetDataAsync("player:volume"));
        Assert.Equal(KefErrorKind.Transport, ex.Kind);
    }

    [Fact]
    public async Task SubscribePostsPathsAndReturnsQueueIdWithBraces()
    {
        _stub.Handler = (_, _) => (200, "\"{eb808ddc-3d52-4382-93e1-cbd6652d74b8}\"");
        var id = await Client.SubscribeAsync(new[] { "player:volume", "settings:/mediaPlayer/mute" });
        Assert.Equal("{eb808ddc-3d52-4382-93e1-cbd6652d74b8}", id);
        var (req, body) = _stub.Requests[0];
        Assert.Equal("/api/event/modifyQueue", req.RequestUri!.AbsolutePath);
        var json = JsonValue.Parse(body);
        Assert.Equal("player:volume", json["subscribe"][0]["path"].StringValue);
        Assert.Equal("itemWithValue", json["subscribe"][0]["type"].StringValue);
        Assert.Equal("settings:/mediaPlayer/mute", json["subscribe"][1]["path"].StringValue);
        Assert.True(json["unsubscribe"].IsArray);
        Assert.Empty(json["unsubscribe"].ArrayItems);
    }

    [Fact]
    public async Task PollPassesQueueIdAndTimeoutAndDecodesItems()
    {
        _stub.Handler = (_, _) => (200, Fixtures.Text("poll-events"));
        var items = await Client.PollAsync("{abc}", 10);
        Assert.Equal(2, items.Count);
        Assert.Equal("player:player/data/playTime", items[0].Path);
        Assert.Equal("update", items[0].ItemType);
        Assert.Equal(59172, items[0].Value["i64_"].IntValue);
        Assert.Equal(JsonValue.I32(42), items[1].Value);
        var (req, _) = _stub.Requests[0];
        Assert.Equal("/api/event/pollQueue", req.RequestUri!.AbsolutePath);
        Assert.Equal("{abc}", Query(req, "queueId"));
        Assert.Equal("10", Query(req, "timeout"));
    }

    [Fact]
    public async Task BadHostThrowsBeforeNetwork()
    {
        var bad = new KefClient("not a host", _stub);
        var ex = await Assert.ThrowsAsync<KefException>(() => bad.GetDataAsync("player:volume"));
        Assert.Equal(KefErrorKind.BadHost, ex.Kind);
        Assert.Empty(_stub.Requests);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS on `KefClient`, `KefException`, `ISpeakerApi`.

- [ ] **Step 3: Implement SpeakerApi.cs and KefClient.cs**

`apps/windows/src/KefKit/SpeakerApi.cs`:
```csharp
namespace KefKit;

public sealed record PollItem(string Path, string ItemType, JsonValue Value);

public enum KefErrorKind { BadHost, Transport, Http, InvalidPath, Decode }

public sealed class KefException : Exception
{
    public KefErrorKind Kind { get; }
    public string? Path { get; }
    public int Status { get; }
    public string Detail { get; }

    private KefException(KefErrorKind kind, string message, string? path = null, int status = 0, string detail = "")
        : base(message)
    {
        Kind = kind; Path = path; Status = status; Detail = detail;
    }

    public static KefException BadHost(string host) => new(KefErrorKind.BadHost, $"not a usable host: '{host}'", detail: host);
    public static KefException Transport(string detail) => new(KefErrorKind.Transport, detail, detail: detail);
    public static KefException Http(int status, string body) => new(KefErrorKind.Http, $"HTTP {status}: {body}", status: status, detail: body);
    public static KefException InvalidPath(string path) => new(KefErrorKind.InvalidPath, $"path not on this firmware: {path}", path: path);
    public static KefException Decode(string path, string detail) => new(KefErrorKind.Decode, $"cannot decode {path}: {detail}", path: path, detail: detail);
}

/// The four speaker operations the app needs. KefClient is the real one; tests inject fakes.
public interface ISpeakerApi
{
    Task<JsonValue> GetDataAsync(string path, CancellationToken ct = default);
    Task SetDataAsync(string path, string roles, JsonValue value, CancellationToken ct = default);
    Task<string> SubscribeAsync(IReadOnlyList<string> paths, CancellationToken ct = default);
    Task<IReadOnlyList<PollItem>> PollAsync(string queueId, int timeoutSeconds, CancellationToken ct = default);
}
```

`apps/windows/src/KefKit/KefClient.cs`:
```csharp
using System.Net.Http.Headers;

namespace KefKit;

/// The speaker's HTTP API on port 80. Port of KefClient.swift.
public sealed class KefClient : ISpeakerApi
{
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(15);
    private readonly string _host;
    private readonly Uri? _baseUri;
    private readonly HttpClient _http;

    public KefClient(string host, HttpMessageHandler? handler = null)
    {
        _host = host;
        var usable = Uri.CheckHostName(host) != UriHostNameType.Unknown
                     && Uri.TryCreate($"http://{host}:80/", UriKind.Absolute, out var uri);
        _baseUri = usable ? uri : null;
        _http = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _http.Timeout = Timeout.InfiniteTimeSpan; // per-request timeouts below
    }

    public async Task<JsonValue> GetDataAsync(string path, CancellationToken ct = default)
    {
        var uri = BuildUri("/api/getData", ("path", path), ("roles", "value"));
        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        var data = await SendAsync(request, path, RequestTimeout, ct);
        return Decode(data, path);
    }

    public async Task SetDataAsync(string path, string roles, JsonValue value, CancellationToken ct = default)
    {
        var body = JsonValue.Object(("path", JsonValue.String(path)), ("roles", JsonValue.String(roles)), ("value", value));
        using var request = new HttpRequestMessage(HttpMethod.Post, BuildUri("/api/setData")) { Content = JsonContent(body) };
        await SendAsync(request, path, RequestTimeout, ct);
    }

    public async Task<string> SubscribeAsync(IReadOnlyList<string> paths, CancellationToken ct = default)
    {
        var entries = paths.Select(p => JsonValue.Object(("path", JsonValue.String(p)), ("type", JsonValue.String("itemWithValue")))).ToArray();
        var body = JsonValue.Object(("subscribe", JsonValue.Array(entries)), ("unsubscribe", JsonValue.Array()));
        using var request = new HttpRequestMessage(HttpMethod.Post, BuildUri("/api/event/modifyQueue")) { Content = JsonContent(body) };
        var data = await SendAsync(request, "modifyQueue", RequestTimeout, ct);
        var id = Decode(data, "modifyQueue").StringValue;
        if (string.IsNullOrEmpty(id)) throw KefException.Decode("modifyQueue", "queue id missing");
        return id;
    }

    public async Task<IReadOnlyList<PollItem>> PollAsync(string queueId, int timeoutSeconds, CancellationToken ct = default)
    {
        var uri = BuildUri("/api/event/pollQueue", ("queueId", queueId), ("timeout", timeoutSeconds.ToString()));
        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        var data = await SendAsync(request, "pollQueue", TimeSpan.FromSeconds(timeoutSeconds + 5), ct);
        var json = Decode(data, "pollQueue");
        if (!json.IsArray) throw KefException.Decode("pollQueue", "expected array");
        return json.ArrayItems
            .Where(item => item["path"].StringValue is not null)
            .Select(item => new PollItem(item["path"].StringValue!, item["itemType"].StringValue ?? "", item["itemValue"]))
            .ToArray();
    }

    // MARK: Internals

    private Uri BuildUri(string endpoint, params (string Name, string Value)[] query)
    {
        if (_baseUri is null) throw KefException.BadHost(_host);
        var builder = new UriBuilder(_baseUri) { Path = endpoint };
        if (query.Length > 0)
            builder.Query = string.Join("&", query.Select(q => $"{Uri.EscapeDataString(q.Name)}={Uri.EscapeDataString(q.Value)}"));
        return builder.Uri;
    }

    private static ByteArrayContent JsonContent(JsonValue body)
    {
        var content = new ByteArrayContent(body.Encode());
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        return content;
    }

    private async Task<byte[]> SendAsync(HttpRequestMessage request, string path, TimeSpan timeout, CancellationToken ct)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(timeout);
        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, HttpCompletionOption.ResponseContentRead, timeoutCts.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw KefException.Transport($"timed out after {timeout.TotalSeconds:0} s");
        }
        catch (HttpRequestException e)
        {
            throw KefException.Transport(e.Message);
        }
        using (response)
        {
            var data = await response.Content.ReadAsByteArrayAsync(ct);
            if (!response.IsSuccessStatusCode)
            {
                var body = System.Text.Encoding.UTF8.GetString(data);
                if (body.Contains("invalidPath")) throw KefException.InvalidPath(path);
                throw KefException.Http((int)response.StatusCode, body);
            }
            return data;
        }
    }

    private static JsonValue Decode(byte[] data, string path)
    {
        try { return JsonValue.Parse(data); }
        catch (System.Text.Json.JsonException e) { throw KefException.Decode(path, e.Message); }
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: all PASS. `BadHostThrowsBeforeNetwork`: `Uri.CheckHostName("not a host")` returns `Unknown`, so `BuildUri` throws before `SendAsync`.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): KefClient over HttpClient — getData, setData, modifyQueue, pollQueue with typed errors"
```

### Task 6: EventLoop, FakeApi and the Wait helper

**Files:**
- Create: `apps/windows/src/KefKit/EventLoop.cs`
- Create: `apps/windows/tests/KefKit.Tests/FakeApi.cs`, `apps/windows/tests/KefKit.Tests/Wait.cs`
- Test: `apps/windows/tests/KefKit.Tests/EventLoopTests.cs` (ports `EventLoopTests.swift`)
- Ports: `EventLoop.swift`, `FakeAPI.swift`

**Interfaces:**
- Produces:
  - `abstract record EventLoopEvent` with nested `sealed record Connected`, `sealed record Items(IReadOnlyList<PollItem> Values)`, `sealed record Disconnected(string Reason)`.
  - `sealed class EventLoop(ISpeakerApi api, int pollTimeoutSeconds = 10, Func<int, CancellationToken, Task>? sleep = null)` with `static IReadOnlyList<string> SubscribedPaths` (the nine paths in `EventLoop.swift`, same order) and `IAsyncEnumerable<EventLoopEvent> Events(CancellationToken ct)`. Loop: subscribe → `Connected` → poll forever, yielding `Items` for non-empty results; any failure → `Disconnected(reason)`, sleep `backoff` seconds (1, 2, 4, 8, 15, 15…), resubscribe. Cancellation ends the enumeration without an event. `sleep` defaults to `Task.Delay`.
- Tests:
  - `sealed class FakeApi : ISpeakerApi` (thread-safe via a lock): `Dictionary<string, JsonValue> GetResponses`, `Dictionary<string, KefException> GetErrors`, `List<string> GetCalls`, `List<(string Path, string Roles, JsonValue Value)> SetCalls`, `KefException? SetError`, `List<Outcome<string>> SubscribeResults` (default one success `"{q1}"`; the last entry repeats), `int SubscribeCount`, `List<Outcome<IReadOnlyList<PollItem>>> PollResults` (an empty list means "quiet speaker": wait until cancelled), `List<string> PollRequests`. `GetDataAsync` for an unknown path returns `[{}]`.
  - `readonly record struct Outcome<T>(T? Value, KefException? Error)` with `static Ok(T)`, `static Fail(KefException)`, `T Get()` that throws the error.
  - `static class Wait { static Task<bool> Until(Func<bool> condition, int timeoutMs = 2000) }` polling every 10 ms with `await Task.Delay(10)`.

- [ ] **Step 1: Write the helpers and the failing tests**

`apps/windows/tests/KefKit.Tests/Wait.cs`:
```csharp
namespace KefKit.Tests;

public static class Wait
{
    /// Polls until the condition holds or the timeout passes. Returns the final value of the condition.
    public static async Task<bool> Until(Func<bool> condition, int timeoutMs = 2000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            if (condition()) return true;
            await Task.Delay(10);
        }
        return condition();
    }
}
```

`apps/windows/tests/KefKit.Tests/FakeApi.cs`:
```csharp
namespace KefKit.Tests;

public readonly record struct Outcome<T>(T? Value, KefException? Error)
{
    public static Outcome<T> Ok(T value) => new(value, null);
    public static Outcome<T> Fail(KefException error) => new(default, error);
    public T Get() => Error is null ? Value! : throw Error;
}

/// A scripted speaker. Port of FakeAPI.swift.
public sealed class FakeApi : ISpeakerApi
{
    private readonly object _gate = new();

    public Dictionary<string, JsonValue> GetResponses { get; } = new();
    public Dictionary<string, KefException> GetErrors { get; } = new();
    public List<string> GetCalls { get; } = new();
    public List<(string Path, string Roles, JsonValue Value)> SetCalls { get; } = new();
    public KefException? SetError { get; set; }
    public List<Outcome<string>> SubscribeResults { get; } = new() { Outcome<string>.Ok("{q1}") };
    public int SubscribeCount { get; private set; }
    public List<Outcome<IReadOnlyList<PollItem>>> PollResults { get; } = new();
    public List<string> PollRequests { get; } = new();

    public Task<JsonValue> GetDataAsync(string path, CancellationToken ct = default)
    {
        lock (_gate)
        {
            GetCalls.Add(path);
            if (GetErrors.TryGetValue(path, out var error)) throw error;
            return Task.FromResult(GetResponses.TryGetValue(path, out var value) ? value : JsonValue.Array(JsonValue.Object()));
        }
    }

    public Task SetDataAsync(string path, string roles, JsonValue value, CancellationToken ct = default)
    {
        lock (_gate)
        {
            SetCalls.Add((path, roles, value));
            if (SetError is not null) throw SetError;
            return Task.CompletedTask;
        }
    }

    public Task<string> SubscribeAsync(IReadOnlyList<string> paths, CancellationToken ct = default)
    {
        Outcome<string> result;
        lock (_gate)
        {
            SubscribeCount++;
            result = SubscribeResults.Count > 1 ? Dequeue(SubscribeResults) : SubscribeResults[0];
        }
        return Task.FromResult(result.Get());
    }

    public async Task<IReadOnlyList<PollItem>> PollAsync(string queueId, int timeoutSeconds, CancellationToken ct = default)
    {
        Outcome<IReadOnlyList<PollItem>>? next;
        lock (_gate)
        {
            PollRequests.Add(queueId);
            next = PollResults.Count == 0 ? null : Dequeue(PollResults);
        }
        if (next is null)
        {
            // Nothing scripted: behave like a quiet speaker until the loop is cancelled.
            await Task.Delay(Timeout.InfiniteTimeSpan, ct);
            return Array.Empty<PollItem>();
        }
        return next.Value.Get();
    }

    private static T Dequeue<T>(List<T> list) { var first = list[0]; list.RemoveAt(0); return first; }
}
```

`apps/windows/tests/KefKit.Tests/EventLoopTests.cs`:
```csharp
namespace KefKit.Tests;

public class EventLoopTests
{
    private static PollItem Volume(int v) => new(KefPath.Volume, "update", JsonValue.I32(v));

    [Fact]
    public async Task SubscribesThenEmitsConnectedAndItems()
    {
        var api = new FakeApi();
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Ok(Array.Empty<PollItem>()));
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Ok(new[] { Volume(42) }));
        var loop = new EventLoop(api, 10, (_, _) => Task.CompletedTask);

        var received = new List<EventLoopEvent>();
        await foreach (var e in loop.Events(TestContext.Current.CancellationToken))
        {
            received.Add(e);
            if (received.Count == 2) break;
        }
        Assert.IsType<EventLoopEvent.Connected>(received[0]);
        var items = Assert.IsType<EventLoopEvent.Items>(received[1]);
        Assert.Equal(new[] { Volume(42) }, items.Values);
        Assert.Equal("{q1}", api.PollRequests[0]);
    }

    [Fact]
    public async Task PollFailureResubscribesWithBackoffAndReconnects()
    {
        var api = new FakeApi();
        api.SubscribeResults.Clear();
        api.SubscribeResults.Add(Outcome<string>.Ok("{q1}"));
        api.SubscribeResults.Add(Outcome<string>.Ok("{q2}"));
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Fail(KefException.Http(500, "gone")));
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Ok(Array.Empty<PollItem>()));
        var sleeps = new List<int>();
        var loop = new EventLoop(api, 10, (s, _) => { sleeps.Add(s); return Task.CompletedTask; });

        var received = new List<EventLoopEvent>();
        await foreach (var e in loop.Events())
        {
            received.Add(e);
            if (received.Count == 3) break;
        }
        Assert.IsType<EventLoopEvent.Connected>(received[0]);
        Assert.IsType<EventLoopEvent.Disconnected>(received[1]);
        Assert.IsType<EventLoopEvent.Connected>(received[2]);
        Assert.Equal(2, api.SubscribeCount);
        Assert.Equal("{q1}", api.PollRequests[0]);
        Assert.All(api.PollRequests.Skip(1), q => Assert.Equal("{q2}", q));
        Assert.Equal(new[] { 1 }, sleeps);
    }

    [Fact]
    public async Task BackoffDoublesAndCapsAt15()
    {
        var api = new FakeApi();
        api.SubscribeResults.Clear();
        for (var i = 0; i < 6; i++) api.SubscribeResults.Add(Outcome<string>.Fail(KefException.Transport("down")));
        api.SubscribeResults.Add(Outcome<string>.Ok("{q}"));
        var sleeps = new List<int>();
        var loop = new EventLoop(api, 10, (s, _) => { sleeps.Add(s); return Task.CompletedTask; });
        await foreach (var e in loop.Events())
            if (e is EventLoopEvent.Connected) break;
        Assert.Equal(new[] { 1, 2, 4, 8, 15, 15 }, sleeps);
    }

    [Fact]
    public async Task CancellationEndsStream()
    {
        var api = new FakeApi();
        var loop = new EventLoop(api, sleep: (_, _) => Task.CompletedTask);
        using var cts = new CancellationTokenSource();
        var count = 0;
        var consumer = Task.Run(async () =>
        {
            await foreach (var _ in loop.Events(cts.Token)) count++;
        });
        await Task.Delay(100);
        cts.Cancel();
        await consumer;
        Assert.Equal(1, count); // only Connected before the quiet poll was cancelled
    }
}
```

If the xUnit version in use has no `TestContext.Current`, drop the argument in the first test (`loop.Events()`).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS on `EventLoop`.

- [ ] **Step 3: Implement EventLoop.cs**

C# forbids `yield return` inside a `try` that has a `catch`, so each network call goes through a small `Attempt` helper and the yield happens outside it.

```csharp
using System.Runtime.CompilerServices;

namespace KefKit;

public abstract record EventLoopEvent
{
    public sealed record Connected : EventLoopEvent;
    public sealed record Items(IReadOnlyList<PollItem> Values) : EventLoopEvent;
    public sealed record Disconnected(string Reason) : EventLoopEvent;
}

/// Subscribe → long-poll → emit, forever. On any failure it emits Disconnected, sleeps with
/// backoff (1, 2, 4, 8, 15 s), resubscribes and emits Connected again so the consumer can
/// refetch state. Port of EventLoop.swift.
public sealed class EventLoop
{
    public static readonly IReadOnlyList<string> SubscribedPaths = new[]
    {
        KefPath.Volume, KefPath.Mute, KefPath.PhysicalSource, KefPath.SpeakerStatus, KefPath.MaximumVolume,
        KefPath.DeviceName, KefPath.PlayerData, KefPath.PlayTime,
        // Accepted by modifyQueue (observed 2026-09-11); whether the speaker pushes an update when
        // the cable state changes is unverified. SpeakerStore.RefreshAllAsync re-reads it on reconnect.
        KefPath.NetworkInfo,
    };

    private readonly ISpeakerApi _api;
    private readonly int _pollTimeout;
    private readonly Func<int, CancellationToken, Task> _sleep;

    public EventLoop(ISpeakerApi api, int pollTimeoutSeconds = 10, Func<int, CancellationToken, Task>? sleep = null)
    {
        _api = api;
        _pollTimeout = pollTimeoutSeconds;
        _sleep = sleep ?? ((seconds, ct) => Task.Delay(TimeSpan.FromSeconds(seconds), ct));
    }

    public async IAsyncEnumerable<EventLoopEvent> Events([EnumeratorCancellation] CancellationToken ct = default)
    {
        var backoff = 1;
        while (!ct.IsCancellationRequested)
        {
            var subscribed = await Attempt(() => _api.SubscribeAsync(SubscribedPaths, ct), ct);
            if (subscribed.Cancelled) yield break;
            if (subscribed.Error is not null)
            {
                yield return new EventLoopEvent.Disconnected(subscribed.Error);
                if (!await SleepAsync(backoff, ct)) yield break;
                backoff = Math.Min(backoff * 2, 15);
                continue;
            }
            var queueId = subscribed.Value!;
            yield return new EventLoopEvent.Connected();
            backoff = 1;

            while (true)
            {
                var polled = await Attempt(() => _api.PollAsync(queueId, _pollTimeout, ct), ct);
                if (polled.Cancelled) yield break;
                if (polled.Error is not null)
                {
                    yield return new EventLoopEvent.Disconnected(polled.Error);
                    if (!await SleepAsync(backoff, ct)) yield break;
                    backoff = Math.Min(backoff * 2, 15);
                    break;
                }
                if (polled.Value!.Count > 0) yield return new EventLoopEvent.Items(polled.Value);
            }
        }
    }

    private readonly record struct Result<T>(T? Value, string? Error, bool Cancelled);

    private static async Task<Result<T>> Attempt<T>(Func<Task<T>> call, CancellationToken ct)
    {
        try { return new(await call(), null, false); }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { return new(default, null, true); }
        catch (Exception e) { return new(default, e.Message, false); }
    }

    /// False when cancelled during the sleep.
    private async Task<bool> SleepAsync(int seconds, CancellationToken ct)
    {
        try { await _sleep(seconds, ct); return !ct.IsCancellationRequested; }
        catch (OperationCanceledException) { return false; }
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: all PASS. `CancellationEndsStream` depends on `FakeApi.PollAsync` honouring the token in `Task.Delay(Timeout.InfiniteTimeSpan, ct)`.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): EventLoop with reconnect backoff; FakeApi and Wait test helpers"
```

### Task 7: SpeakerStore — state, lifecycle, applying events

**Files:**
- Create: `apps/windows/src/KefKit/SpeakerStore.cs`
- Create: `apps/windows/tests/KefKit.Tests/SingleThreadContext.cs`
- Test: `apps/windows/tests/KefKit.Tests/SpeakerStoreTests.cs` (the read-side half of `SpeakerStoreTests.swift`; the `availableSources` cases of `SourceSelectionTests.swift`)
- Ports: `SpeakerStore.swift` (everything except the `// MARK: Writes` section, which is Task 8)

**Interfaces:**
- Produces:
  - `abstract record SpeakerConnection` with nested `sealed record Connecting`, `sealed record Connected`, `sealed record Reconnecting(string Reason)`.
  - `sealed class SpeakerStore : ObservableObject` with constructor `SpeakerStore(ISpeakerApi api, TimeSpan? coalesceInterval = null, TimeSpan? echoTtl = null, TimeSpan? sourceSwitchCooldown = null)` (defaults 100 ms, 2 s, 2 s). Read-only observable properties: `int Volume`, `int MaxVolume` (100), `bool IsMuted`, `PhysicalSource Source`, `NetworkMedium NetworkMedium`, `SpeakerStatus Status`, `NowPlaying NowPlaying`, `int PlayTimeMs`, `string DeviceName`, `SpeakerConnection Connection` (starts `Connecting`), `bool HasLoadedNowPlaying`, `string? LastError`, `bool IsSwitchingSource`. Derived: `bool IsStandby`, `bool AcceptsVolumeWrites`, `bool IsReady`, `bool MuteHeldBySource`, `string? MuteHint`, `string Headline`, `string SourceDisplayName`, `IReadOnlyList<PhysicalSource> AvailableSources`, `string SourceLine`. Methods: `void Start()`, `void Stop()`, `void Apply(PollItem item)`, `Task RefreshAllAsync()`. `ISpeakerApi Api`.
  - Threading contract, in a doc comment on the class: call every member on one thread; the store's `await`s resume on that thread's `SynchronizationContext`. In the app that is the UI thread; in tests it is `SingleThreadContext`.
- Tests: `sealed class SingleThreadContext : SynchronizationContext, IDisposable` with `Task RunAsync(Func<Task> body)` that runs the body on the context's thread and completes when the body's task completes.

- [ ] **Step 1: Write the test context and the failing tests**

`apps/windows/tests/KefKit.Tests/SingleThreadContext.cs`:
```csharp
using System.Collections.Concurrent;

namespace KefKit.Tests;

/// One thread that runs everything posted to it, in order: the test stand-in for the UI
/// thread. Awaits inside RunAsync bodies resume here, exactly as the store's own awaits do.
public sealed class SingleThreadContext : SynchronizationContext, IDisposable
{
    private readonly BlockingCollection<(SendOrPostCallback Callback, object? State)> _queue = new();
    private readonly Thread _thread;

    public SingleThreadContext()
    {
        _thread = new Thread(Run) { IsBackground = true, Name = "test-main" };
        _thread.Start();
    }

    private void Run()
    {
        SetSynchronizationContext(this);
        foreach (var (callback, state) in _queue.GetConsumingEnumerable()) callback(state);
    }

    public override void Post(SendOrPostCallback d, object? state) => _queue.Add((d, state));
    public override void Send(SendOrPostCallback d, object? state) => throw new NotSupportedException("Send is not used");

    public Task RunAsync(Func<Task> body)
    {
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Post(async _ =>
        {
            try { await body(); done.SetResult(); }
            catch (Exception e) { done.SetException(e); }
        }, null);
        return done.Task;
    }

    public void Dispose() => _queue.CompleteAdding();
}
```

`apps/windows/tests/KefKit.Tests/SpeakerStoreTests.cs` (first half; Task 8 appends to this file):
```csharp
namespace KefKit.Tests;

public class SpeakerStoreTests : IDisposable
{
    private readonly SingleThreadContext _main = new();
    public void Dispose() => _main.Dispose();
    private Task OnMain(Func<Task> body) => _main.RunAsync(body);

    private static JsonValue Envelope(string type, string value) =>
        JsonValue.Object(("type", JsonValue.String(type)), (type, JsonValue.String(value)));
    private static readonly JsonValue Standby = Envelope("kefSpeakerStatus", "standby");
    private static readonly JsonValue PowerOn = Envelope("kefSpeakerStatus", "powerOn");
    private static PollItem Item(string path, JsonValue value) => new(path, "update", value);

    internal static FakeApi MakeApi()
    {
        var api = new FakeApi();
        api.GetResponses[KefPath.Volume] = JsonValue.Parse(Fixtures.Load("volume"));
        api.GetResponses[KefPath.Mute] = JsonValue.Parse(Fixtures.Load("mute"));
        api.GetResponses[KefPath.MaximumVolume] = JsonValue.Array(JsonValue.I32(100));
        api.GetResponses[KefPath.PhysicalSource] = JsonValue.Array(Envelope("kefPhysicalSource", "wifi"));
        api.GetResponses[KefPath.SpeakerStatus] = JsonValue.Array(PowerOn);
        api.GetResponses[KefPath.DeviceName] = JsonValue.Array(Envelope("string_", "KEF LSX II LT"));
        api.GetResponses[KefPath.PlayerData] = JsonValue.Parse(Fixtures.Load("player-data-airplay"));
        api.GetResponses[KefPath.PlayTime] = JsonValue.Array(JsonValue.Object(("type", JsonValue.String("i64_")), ("i64_", JsonValue.Number(5000))));
        api.GetResponses[KefPath.NetworkInfo] = JsonValue.Parse(Fixtures.Load("network-info-wired"));
        return api;
    }

    [Fact]
    public Task StartConnectsAndLoadsInitialState() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api);
        store.Start();
        try
        {
            Assert.True(await Wait.Until(() => store.Connection is SpeakerConnection.Connected && store.NowPlaying.Title == "Dr. Music"));
            Assert.Equal(30, store.Volume);
            Assert.False(store.IsMuted);
            Assert.Equal(100, store.MaxVolume);
            Assert.Equal(new PhysicalSource("wifi"), store.Source);
            Assert.Equal(SpeakerStatus.PowerOn, store.Status);
            Assert.Equal("KEF LSX II LT", store.DeviceName);
            Assert.Equal(5000, store.PlayTimeMs);
            Assert.Equal("Dr. Music", store.Headline);
            Assert.Equal(NetworkMedium.Ethernet, store.NetworkMedium);
            Assert.Equal("AirPlay · Ethernet", store.SourceLine);
        }
        finally { store.Stop(); }
    });

    /// The volume hotkeys ask this before they swallow a key press.
    [Fact]
    public Task AcceptsVolumeWritesOnlyWhileConnectedAndAwake() => OnMain(async () =>
    {
        var store = new SpeakerStore(MakeApi());
        Assert.False(store.AcceptsVolumeWrites);
        store.Start();
        try
        {
            Assert.True(await Wait.Until(() => store.Connection is SpeakerConnection.Connected));
            Assert.True(store.AcceptsVolumeWrites);
            store.Apply(Item(KefPath.SpeakerStatus, Standby));
            Assert.True(store.IsStandby);
            Assert.False(store.AcceptsVolumeWrites);
            store.Apply(Item(KefPath.SpeakerStatus, PowerOn));
            Assert.True(store.AcceptsVolumeWrites);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task SourceLineFallsBackToNetworkWithoutNetworkInfo() => OnMain(async () =>
    {
        var api = MakeApi();
        api.GetResponses.Remove(KefPath.NetworkInfo);
        var store = new SpeakerStore(api);
        store.Start();
        try
        {
            Assert.True(await Wait.Until(() => store.Connection is SpeakerConnection.Connected && store.HasLoadedNowPlaying));
            Assert.Equal(NetworkMedium.Unknown, store.NetworkMedium);
            Assert.Equal("AirPlay · Network", store.SourceLine);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task NetworkInfoEventSwitchesMedium() => OnMain(async () =>
    {
        var api = MakeApi();
        var wireless = JsonValue.Parse("""{"type":"networkInfo","networkInfo":{"wired":{"state":"down"},"wireless":{"state":"up"}}}""");
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Ok(new[] { Item(KefPath.NetworkInfo, wireless) }));
        var store = new SpeakerStore(api);
        store.Start();
        try
        {
            Assert.True(await Wait.Until(() => store.NetworkMedium == NetworkMedium.Wifi));
            Assert.Equal("AirPlay · Wi-Fi", store.SourceLine);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task EventsUpdateState() => OnMain(async () =>
    {
        var api = MakeApi();
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Ok(new[]
        {
            Item(KefPath.Volume, JsonValue.I32(55)),
            Item(KefPath.Mute, JsonValue.BoolEnvelope(true)),
            Item(KefPath.PlayTime, JsonValue.Object(("type", JsonValue.String("i64_")), ("i64_", JsonValue.Number(60172)))),
            Item(KefPath.SpeakerStatus, Standby),
            Item(KefPath.PlayerData, JsonValue.Parse(Fixtures.Load("player-data-googlecast"))[0]),
        }));
        var store = new SpeakerStore(api);
        store.Start();
        try
        {
            Assert.True(await Wait.Until(() => store.Volume == 55));
            Assert.True(store.IsMuted);
            Assert.Equal(60172, store.PlayTimeMs);
            Assert.True(store.IsStandby);
            Assert.Equal("Casting Roon", store.Headline);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task DisconnectedMarksReconnectingAndKeepsState() => OnMain(async () =>
    {
        var api = MakeApi();
        api.SubscribeResults.Clear();
        api.SubscribeResults.Add(Outcome<string>.Ok("{q1}"));
        api.SubscribeResults.Add(Outcome<string>.Ok("{q2}"));
        api.PollResults.Add(Outcome<IReadOnlyList<PollItem>>.Fail(KefException.Transport("cable pulled")));
        var store = new SpeakerStore(api);
        store.Start();
        try
        {
            Assert.True(await Wait.Until(() => store.Connection is SpeakerConnection.Reconnecting, 4000));
            Assert.Equal(30, store.Volume);
            Assert.True(await Wait.Until(() => store.Connection is SpeakerConnection.Connected && api.SubscribeCount == 2, 4000));
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task MuteIsHeldBySourceOnlyWhileAirPlayPlaysMuted() => OnMain(async () =>
    {
        var store = new SpeakerStore(MakeApi());
        store.Apply(Item(KefPath.PlayerData, JsonValue.Parse(Fixtures.Load("player-data-airplay"))[0]));
        Assert.False(store.MuteHeldBySource);
        store.Apply(Item(KefPath.Mute, JsonValue.BoolEnvelope(true)));
        Assert.True(store.MuteHeldBySource);
        Assert.Equal("Unmute from the AirPlay source.", store.MuteHint);
        store.Apply(Item(KefPath.PlayerData, JsonValue.Parse(Fixtures.Load("player-data-googlecast"))[0]));
        Assert.False(store.MuteHeldBySource);
        Assert.Null(store.MuteHint);
        await Task.CompletedTask;
    });

    [Fact]
    public Task InvalidPathDuringRefreshDoesNotBreakOthers() => OnMain(async () =>
    {
        var api = MakeApi();
        api.GetErrors[KefPath.PlayTime] = KefException.InvalidPath(KefPath.PlayTime);
        var store = new SpeakerStore(api);
        await store.RefreshAllAsync();
        Assert.Equal(30, store.Volume);
        Assert.Equal("KEF LSX II LT", store.DeviceName);
        Assert.Equal(0, store.PlayTimeMs);
    });

    [Fact]
    public Task AvailableSourcesFollowsTheActiveInput() => OnMain(async () =>
    {
        var store = new SpeakerStore(new FakeApi());
        Assert.Equal(PhysicalSource.Selectable, store.AvailableSources);
        store.Apply(Item(KefPath.PhysicalSource, Envelope("kefPhysicalSource", "optical")));
        Assert.Equal(PhysicalSource.Selectable, store.AvailableSources);
        store.Apply(Item(KefPath.PhysicalSource, Envelope("kefPhysicalSource", "coaxial")));
        Assert.Equal(PhysicalSource.Selectable.Append(new PhysicalSource("coaxial")), store.AvailableSources);
        store.Apply(Item(KefPath.PhysicalSource, Envelope("kefPhysicalSource", "standby")));
        Assert.Equal(PhysicalSource.Selectable, store.AvailableSources);
        await Task.CompletedTask;
    });
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS on `SpeakerStore`, `SpeakerConnection`.

- [ ] **Step 3: Implement the store (read side)**

```csharp
using CommunityToolkit.Mvvm.ComponentModel;

namespace KefKit;

public abstract record SpeakerConnection
{
    public sealed record Connecting : SpeakerConnection;
    public sealed record Connected : SpeakerConnection;
    public sealed record Reconnecting(string Reason) : SpeakerConnection;
}

/// The speaker's state as the widget sees it, kept current by the EventLoop, plus the writes.
/// Port of SpeakerStore.swift.
///
/// Threading: call every member on one thread. The store starts its loops from that thread
/// without Task.Run, so every await resumes on that thread's SynchronizationContext — the
/// dispatcher in the app, SingleThreadContext in tests. That is the .NET form of @MainActor.
public sealed class SpeakerStore : ObservableObject
{
    private int _volume;
    private int _maxVolume = 100;
    private bool _isMuted;
    private PhysicalSource _source = PhysicalSource.Unknown;
    private NetworkMedium _networkMedium = NetworkMedium.Unknown;
    private SpeakerStatus _status = SpeakerStatus.Unknown("");
    private NowPlaying _nowPlaying = NowPlaying.Empty;
    private int _playTimeMs;
    private string _deviceName = "";
    private SpeakerConnection _connection = new SpeakerConnection.Connecting();
    private bool _hasLoadedNowPlaying;
    private string? _lastError;
    private bool _isSwitchingSource;

    public int Volume { get => _volume; private set => SetProperty(ref _volume, value); }
    public int MaxVolume { get => _maxVolume; private set => SetProperty(ref _maxVolume, value); }
    public bool IsMuted { get => _isMuted; private set => SetProperty(ref _isMuted, value); }
    public PhysicalSource Source { get => _source; private set => SetProperty(ref _source, value); }
    public NetworkMedium NetworkMedium { get => _networkMedium; private set => SetProperty(ref _networkMedium, value); }
    public SpeakerStatus Status { get => _status; private set => SetProperty(ref _status, value); }
    public NowPlaying NowPlaying { get => _nowPlaying; private set => SetProperty(ref _nowPlaying, value); }
    public int PlayTimeMs { get => _playTimeMs; private set => SetProperty(ref _playTimeMs, value); }
    public string DeviceName { get => _deviceName; private set => SetProperty(ref _deviceName, value); }
    public SpeakerConnection Connection { get => _connection; private set => SetProperty(ref _connection, value); }
    /// True once the first now-playing record arrived; views show a loading placeholder before.
    public bool HasLoadedNowPlaying { get => _hasLoadedNowPlaying; private set => SetProperty(ref _hasLoadedNowPlaying, value); }
    public string? LastError { get => _lastError; private set => SetProperty(ref _lastError, value); }
    /// True for the cooldown after an input switch (Task 8).
    public bool IsSwitchingSource { get => _isSwitchingSource; private set => SetProperty(ref _isSwitchingSource, value); }

    public ISpeakerApi Api { get; }

    private readonly EventLoop _loop;
    private readonly TimeSpan _coalesceInterval;
    private readonly TimeSpan _echoTtl;
    private readonly TimeSpan _sourceSwitchCooldown;
    private CancellationTokenSource? _loopCts;
    private readonly Dictionary<string, List<(JsonValue Value, DateTime At)>> _expectedEchoes = new();
    private readonly HashSet<string> _reportedInvalidPaths = new();

    public SpeakerStore(ISpeakerApi api, TimeSpan? coalesceInterval = null, TimeSpan? echoTtl = null, TimeSpan? sourceSwitchCooldown = null)
    {
        Api = api;
        _loop = new EventLoop(api);
        _coalesceInterval = coalesceInterval ?? TimeSpan.FromMilliseconds(100);
        _echoTtl = echoTtl ?? TimeSpan.FromSeconds(2);
        _sourceSwitchCooldown = sourceSwitchCooldown ?? TimeSpan.FromSeconds(2);
    }

    // MARK: Derived

    public bool IsStandby => Status == SpeakerStatus.Standby;
    /// Whether a volume write would reach the speaker; the volume hotkeys leave the keys to the OS otherwise.
    public bool AcceptsVolumeWrites => Connection is SpeakerConnection.Connected && !IsStandby;
    public bool IsReady => Connection is SpeakerConnection.Connected && HasLoadedNowPlaying;
    /// Observed 2026-09-11: while an AirPlay stream plays, the sender owns the mute state.
    public bool MuteHeldBySource =>
        IsMuted && NowPlaying.ServiceId == "airplay" && NowPlaying.Controls is null && NowPlaying.State == PlaybackState.Playing;
    public string? MuteHint => MuteHeldBySource ? "Unmute from the AirPlay source." : null;
    public string Headline => NowPlaying.Headline(Source);
    public string SourceDisplayName => Source.Kind == PhysicalSourceKind.Network ? NetworkMedium.DisplayName() : Source.DisplayName;

    public IReadOnlyList<PhysicalSource> AvailableSources
    {
        get
        {
            var sources = PhysicalSource.Selectable.ToList();
            if (Source.IsSelectable && !sources.Contains(Source)) sources.Add(Source);
            return sources;
        }
    }

    public string SourceLine
    {
        get
        {
            if (NowPlaying.IsPhysicalInput) return NowPlaying.State == PlaybackState.Playing ? "Receiving audio" : "Idle";
            var parts = new[] { NowPlaying.ServiceName, SourceDisplayName }.Where(p => p is not null);
            return string.Join(" · ", parts);
        }
    }

    // MARK: Lifecycle

    public void Start()
    {
        if (_loopCts is not null) return;
        Connection = new SpeakerConnection.Connecting();
        _loopCts = new CancellationTokenSource();
        _ = ConsumeAsync(_loopCts.Token);
    }

    public void Stop()
    {
        _loopCts?.Cancel();
        _loopCts = null;
        StopWrites(); // Task 8: writer generation bump, cooldown cancel
    }

    private async Task ConsumeAsync(CancellationToken ct)
    {
        try
        {
            await foreach (var e in _loop.Events(ct))
            {
                if (ct.IsCancellationRequested) break;
                switch (e)
                {
                    case EventLoopEvent.Connected:
                        Connection = new SpeakerConnection.Connected();
                        await RefreshAllAsync();
                        break;
                    case EventLoopEvent.Disconnected d:
                        Connection = new SpeakerConnection.Reconnecting(d.Reason);
                        break;
                    case EventLoopEvent.Items items:
                        foreach (var item in items.Values) Apply(item);
                        break;
                }
            }
        }
        catch (OperationCanceledException) { }
    }

    /// Fetches every subscribed path once and feeds it through Apply.
    public async Task RefreshAllAsync()
    {
        foreach (var path in EventLoop.SubscribedPaths)
        {
            try
            {
                var json = await Api.GetDataAsync(path);
                Apply(new PollItem(path, "update", json[0]));
            }
            catch (KefException e) when (e.Kind == KefErrorKind.InvalidPath)
            {
                if (_reportedInvalidPaths.Add(path)) Log.Error($"Path not on this firmware: {path}");
            }
            catch (KefException e) when (e.Kind == KefErrorKind.Transport)
            {
                Connection = new SpeakerConnection.Reconnecting(e.Detail);
                return;
            }
            catch (Exception e)
            {
                Log.Error($"getData {path} failed: {e.Message}");
            }
        }
    }

    // MARK: Applying speaker state

    public void Apply(PollItem item)
    {
        if (ConsumeEcho(item.Path, item.Value)) return;
        switch (item.Path)
        {
            case KefPath.Volume: if (item.Value["i32_"].IntValue is long v) Volume = (int)v; break;
            case KefPath.Mute: if (item.Value["bool_"].BoolValue is bool m) IsMuted = m; break;
            case KefPath.MaximumVolume: if (item.Value["i32_"].IntValue is long max and > 0) MaxVolume = (int)max; break;
            case KefPath.PhysicalSource: if (item.Value["kefPhysicalSource"].StringValue is string s) Source = new PhysicalSource(s); break;
            case KefPath.SpeakerStatus: Status = SpeakerStatus.From(item.Value["kefSpeakerStatus"].StringValue); break;
            case KefPath.DeviceName: if (item.Value["string_"].StringValue is string n) DeviceName = n; break;
            case KefPath.PlayerData: NowPlaying = NowPlayingParser.Parse(item.Value); HasLoadedNowPlaying = true; break;
            case KefPath.PlayTime: if (item.Value["i64_"].IntValue is long t) PlayTimeMs = (int)t; break;
            case KefPath.NetworkInfo: NetworkMedium = NetworkMediumParser.From(item.Value); break;
        }
    }

    /// Tracks every outstanding self-write per path, so an echo of a superseded write is not
    /// misread as a remote change. Expired entries are pruned on every check.
    private bool ConsumeEcho(string path, JsonValue value)
    {
        if (!_expectedEchoes.TryGetValue(path, out var pending)) return false;
        var now = DateTime.UtcNow;
        pending.RemoveAll(e => now - e.At > _echoTtl);
        var index = pending.FindIndex(e => e.Value == value);
        if (pending.Count == 0) _expectedEchoes.Remove(path);
        if (index < 0) return false;
        pending.RemoveAt(index);
        if (pending.Count == 0) _expectedEchoes.Remove(path);
        return true;
    }

    // Task 8 fills these in.
    private void StopWrites() { }
}

/// Minimal logging seam; the app replaces the sink (Debug output + log.txt) in Plan 2.
public static class Log
{
    public static Action<string> Sink { get; set; } = message => System.Diagnostics.Debug.WriteLine(message);
    public static void Error(string message) => Sink("[error] " + message);
    public static void Info(string message) => Sink("[info] " + message);
}
```

Note the ordering in `ConsumeEcho`: the index is computed before the empty-check so the first `Remove` cannot invalidate it; keep it as written.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: all PASS. If `DisconnectedMarksReconnectingAndKeepsState` times out, the loop's 1 s backoff sleep is real here (no `sleep` injected into the store's `EventLoop`): the test allows 4 s, as the Swift one does.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): SpeakerStore read side — state, event loop consumer, echo table, derived labels"
```

### Task 8: SpeakerStore — writes: volume coalescing, echo suppression, mute, transport, power, input switching

**Files:**
- Modify: `apps/windows/src/KefKit/SpeakerStore.cs` (replace the `StopWrites` stub, add the `// MARK: Writes` section)
- Test: `apps/windows/tests/KefKit.Tests/SpeakerStoreTests.cs` (append the write-side cases of `SpeakerStoreTests.swift`), `apps/windows/tests/KefKit.Tests/SourceSelectionTests.cs` (the `selectSource` cases of `SourceSelectionTests.swift`)
- Ports: `SpeakerStore.swift` `// MARK: Writes`

**Interfaces:**
- Consumes: everything from Task 7.
- Produces on `SpeakerStore`: `void SetVolume(int value)` (optimistic, clamped to `0..MaxVolume`, coalesced to one write per `coalesceInterval`, last value wins), `Task ToggleMuteAsync()`, `Task PlayPauseAsync()` (`stop` when `NowPlaying.Controls is null`, else `pause`), `Task NextAsync()`, `Task PreviousAsync()`, `Task TogglePowerAsync()`, `Task SelectSourceAsync(PhysicalSource target)` (refused while `IsSwitchingSource`; a successful write starts the cooldown). Writes with `roles == "value"` register an expected echo unless `trackEcho` is false (power and source, whose echo *is* the state change).

- [ ] **Step 1: Write the failing tests**

Append to `SpeakerStoreTests.cs` (inside the class):
```csharp
    [Fact]
    public Task SetVolumeIsOptimisticClampedAndCoalesced() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api, coalesceInterval: TimeSpan.FromMilliseconds(50));

        // A synchronous burst: the writer only runs once this method yields, so one write with the last value.
        foreach (var v in new[] { 31, 32, 33, 34, 35, 140 }) store.SetVolume(v);
        Assert.Equal(100, store.Volume); // clamped to MaxVolume immediately
        Assert.True(await Wait.Until(() => api.SetCalls.Count == 1));
        Assert.Equal(JsonValue.I32(100), api.SetCalls[^1].Value);

        // A value written at once, then two more during the 50 ms coalescing sleep: only the last is written.
        store.SetVolume(50);
        Assert.True(await Wait.Until(() => api.SetCalls.Count == 2));
        store.SetVolume(51);
        store.SetVolume(52);
        await Task.Delay(150);
        Assert.Equal(new[] { JsonValue.I32(100), JsonValue.I32(50), JsonValue.I32(52) }, api.SetCalls.Select(c => c.Value));
        Assert.Equal(KefPath.Volume, api.SetCalls[^1].Path);
        Assert.Equal("value", api.SetCalls[^1].Roles);
    });

    [Fact]
    public Task EchoOfOwnWriteIsIgnoredButOtherValuesApply() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api, coalesceInterval: TimeSpan.FromMilliseconds(10));
        store.SetVolume(40);
        Assert.True(await Wait.Until(() => api.SetCalls.Count == 1));
        store.Apply(Item(KefPath.Volume, JsonValue.I32(40))); // echo
        Assert.Equal(40, store.Volume);
        store.Apply(Item(KefPath.Volume, JsonValue.I32(41))); // remote
        Assert.Equal(41, store.Volume);
        store.Apply(Item(KefPath.Volume, JsonValue.I32(40))); // echo already consumed → real
        Assert.Equal(40, store.Volume);
    });

    [Fact]
    public Task ExpiredEchoIsApplied() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api, coalesceInterval: TimeSpan.FromMilliseconds(10), echoTtl: TimeSpan.FromMilliseconds(50));
        store.SetVolume(40);
        Assert.True(await Wait.Until(() => api.SetCalls.Count == 1));
        store.Apply(Item(KefPath.Volume, JsonValue.I32(20))); // remote changed meanwhile
        Assert.Equal(20, store.Volume);
        await Task.Delay(100);
        store.Apply(Item(KefPath.Volume, JsonValue.I32(40))); // late echo, expired → applied
        Assert.Equal(40, store.Volume);
    });

    [Fact]
    public Task MultipleOutstandingVolumeEchoesAreTrackedIndependently() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api, coalesceInterval: TimeSpan.FromMilliseconds(10));
        store.SetVolume(50);
        Assert.True(await Wait.Until(() => api.SetCalls.Count == 1));
        store.SetVolume(52);
        Assert.True(await Wait.Until(() => api.SetCalls.Count == 2));
        store.Apply(Item(KefPath.Volume, JsonValue.I32(50))); // echo of the first (superseded) write
        Assert.Equal(52, store.Volume);
        store.Apply(Item(KefPath.Volume, JsonValue.I32(52))); // echo of the second write
        Assert.Equal(52, store.Volume);
    });

    [Fact]
    public Task MultipleOutstandingMuteEchoesAreTrackedIndependently() => OnMain(async () =>
    {
        var store = new SpeakerStore(MakeApi());
        await store.ToggleMuteAsync(); // false -> true
        await store.ToggleMuteAsync(); // true -> false
        Assert.False(store.IsMuted);
        store.Apply(Item(KefPath.Mute, JsonValue.BoolEnvelope(true)));  // echo of the first write
        Assert.False(store.IsMuted);
        store.Apply(Item(KefPath.Mute, JsonValue.BoolEnvelope(false))); // echo of the second write
        Assert.False(store.IsMuted);
    });

    [Fact]
    public Task FailedVolumeWriteRevertsFromSpeaker() => OnMain(async () =>
    {
        var api = MakeApi();
        api.SetError = KefException.Http(500, "nope");
        var store = new SpeakerStore(api, coalesceInterval: TimeSpan.FromMilliseconds(10));
        store.Apply(Item(KefPath.Volume, JsonValue.I32(30)));
        store.SetVolume(70);
        Assert.Equal(70, store.Volume);
        Assert.True(await Wait.Until(() => store.Volume == 30 && store.LastError is not null));
    });

    [Fact]
    public Task ToggleMuteWritesBoolEnvelopeAndRevertsOnFailure() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api);
        await store.ToggleMuteAsync();
        Assert.True(store.IsMuted);
        Assert.Equal(KefPath.Mute, api.SetCalls[^1].Path);
        Assert.Equal(JsonValue.BoolEnvelope(true), api.SetCalls[^1].Value);

        api.SetError = KefException.Transport("down");
        await store.ToggleMuteAsync();
        Assert.True(store.IsMuted); // reverted back after the failed write of false
        Assert.NotNull(store.LastError);
    });

    [Fact]
    public Task StopInvalidatesInFlightWriterSoNewWritesWin() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api, coalesceInterval: TimeSpan.FromMilliseconds(10));
        store.SetVolume(10);
        store.Stop();
        store.SetVolume(20);
        store.SetVolume(30);
        await Task.Delay(200);
        var values = api.SetCalls.Select(c => c.Value).ToList();
        Assert.Equal(JsonValue.I32(30), values[^1]);
        Assert.Equal(values.Count - 1, values.IndexOf(JsonValue.I32(30))); // nothing landed after 30
        Assert.Equal(30, store.Volume);
    });

    [Fact]
    public Task TogglePowerWritesStandbySourceWhenOn() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api);
        store.Apply(Item(KefPath.SpeakerStatus, PowerOn));
        await store.TogglePowerAsync();
        Assert.Equal(KefPath.PhysicalSource, api.SetCalls[^1].Path);
        Assert.Equal("value", api.SetCalls[^1].Roles);
        Assert.Equal("standby", api.SetCalls[^1].Value["kefPhysicalSource"].StringValue);
    });

    [Fact]
    public Task TogglePowerWritesPowerOnWhenInStandby() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api);
        store.Apply(Item(KefPath.SpeakerStatus, Standby));
        Assert.True(store.IsStandby);
        await store.TogglePowerAsync();
        Assert.Equal(KefPath.SpeakerStatus, api.SetCalls[^1].Path);
        Assert.Equal("powerOn", api.SetCalls[^1].Value["kefSpeakerStatus"].StringValue);
    });

    [Fact]
    public Task PowerStatusEventAfterPowerOnIsApplied() => OnMain(async () =>
    {
        var store = new SpeakerStore(MakeApi());
        store.Apply(Item(KefPath.SpeakerStatus, Standby));
        await store.TogglePowerAsync();
        store.Apply(Item(KefPath.SpeakerStatus, PowerOn)); // the speaker's status change, not an echo
        Assert.Equal(SpeakerStatus.PowerOn, store.Status);
        Assert.False(store.IsStandby);
    });

    [Fact]
    public Task PlayPauseSendsStopWhenSourceListsNoControls() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api);
        store.Apply(Item(KefPath.PlayerData, JsonValue.Parse(Fixtures.Load("player-data-airplay"))[0]));
        await store.PlayPauseAsync();
        Assert.Equal(KefPath.PlayerControl, api.SetCalls[^1].Path);
        Assert.Equal("activate", api.SetCalls[^1].Roles);
        Assert.Equal(JsonValue.Control("stop"), api.SetCalls[^1].Value);
    });

    [Fact]
    public Task TransportCommandsUseActivateRole() => OnMain(async () =>
    {
        var api = MakeApi();
        var store = new SpeakerStore(api);
        store.Apply(Item(KefPath.PlayerData, JsonValue.Parse(Fixtures.Load("player-data-googlecast"))[0]));
        await store.PlayPauseAsync();
        await store.NextAsync();
        await store.PreviousAsync();
        Assert.All(api.SetCalls, c => { Assert.Equal(KefPath.PlayerControl, c.Path); Assert.Equal("activate", c.Roles); });
        Assert.Equal(new[] { JsonValue.Control("pause"), JsonValue.Control("next"), JsonValue.Control("previous") }, api.SetCalls.Select(c => c.Value));
    });
```

New file `apps/windows/tests/KefKit.Tests/SourceSelectionTests.cs`:
```csharp
namespace KefKit.Tests;

public class SourceSelectionTests : IDisposable
{
    private readonly SingleThreadContext _main = new();
    public void Dispose() => _main.Dispose();
    private Task OnMain(Func<Task> body) => _main.RunAsync(body);

    private static JsonValue Source(string raw) =>
        JsonValue.Object(("type", JsonValue.String("kefPhysicalSource")), ("kefPhysicalSource", JsonValue.String(raw)));
    private static PollItem SourceItem(string raw) => new(KefPath.PhysicalSource, "update", Source(raw));

    [Fact]
    public Task SelectSourceWritesThePhysicalSourceEnvelope() => OnMain(async () =>
    {
        var api = new FakeApi();
        var store = new SpeakerStore(api);
        await store.SelectSourceAsync(new PhysicalSource("optical"));
        Assert.Single(api.SetCalls);
        Assert.Equal(KefPath.PhysicalSource, api.SetCalls[^1].Path);
        Assert.Equal("value", api.SetCalls[^1].Roles);
        Assert.Equal(Source("optical"), api.SetCalls[^1].Value);
    });

    /// Not applied optimistically: the speaker's echo IS the state change.
    [Fact]
    public Task SourceEventAfterSelectSourceIsApplied() => OnMain(async () =>
    {
        var store = new SpeakerStore(new FakeApi());
        store.Apply(SourceItem("usb"));
        await store.SelectSourceAsync(new PhysicalSource("optical"));
        Assert.Equal("usb", store.Source.Raw);
        store.Apply(SourceItem("optical"));
        Assert.Equal("optical", store.Source.Raw);
    });

    [Fact]
    public Task SelectingTheActiveSourceDoesNotWrite() => OnMain(async () =>
    {
        var api = new FakeApi();
        var store = new SpeakerStore(api);
        store.Apply(SourceItem("usb"));
        await store.SelectSourceAsync(new PhysicalSource("usb"));
        Assert.Empty(api.SetCalls);
    });

    [Fact]
    public Task SelectSourceStartsACooldownThatBlocksFurtherSwitches() => OnMain(async () =>
    {
        var api = new FakeApi();
        var store = new SpeakerStore(api, sourceSwitchCooldown: TimeSpan.FromMilliseconds(200));
        Assert.False(store.IsSwitchingSource);
        await store.SelectSourceAsync(new PhysicalSource("optical"));
        Assert.True(store.IsSwitchingSource);
        await store.SelectSourceAsync(new PhysicalSource("tv"));
        Assert.Single(api.SetCalls); // second switch inside the cooldown must not write
        Assert.True(await Wait.Until(() => !store.IsSwitchingSource));
        await store.SelectSourceAsync(new PhysicalSource("tv"));
        Assert.Equal(2, api.SetCalls.Count);
    });

    [Fact]
    public Task FailedSelectSourceDoesNotStartACooldownAndReportsAnError() => OnMain(async () =>
    {
        var api = new FakeApi { SetError = KefException.Http(500, "nope") };
        var store = new SpeakerStore(api, sourceSwitchCooldown: TimeSpan.FromSeconds(10));
        await store.SelectSourceAsync(new PhysicalSource("optical"));
        Assert.False(store.IsSwitchingSource);
        Assert.NotNull(store.LastError);
    });

    [Fact]
    public Task StopEndsTheCooldown() => OnMain(async () =>
    {
        var store = new SpeakerStore(new FakeApi(), sourceSwitchCooldown: TimeSpan.FromSeconds(10));
        await store.SelectSourceAsync(new PhysicalSource("optical"));
        Assert.True(store.IsSwitchingSource);
        store.Stop();
        Assert.False(store.IsSwitchingSource);
    });
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: build FAILS on `SetVolume`, `ToggleMuteAsync`, `SelectSourceAsync`, …

- [ ] **Step 3: Implement the write side**

Replace the `StopWrites` stub and add these members to `SpeakerStore`:

```csharp
    private int? _pendingVolume;
    private Task? _volumeWriter;
    private int _writerGeneration;
    private CancellationTokenSource? _sourceCooldown;

    private void StopWrites()
    {
        _writerGeneration++;
        _volumeWriter = null;
        _sourceCooldown?.Cancel();
        _sourceCooldown = null;
        IsSwitchingSource = false;
    }

    // MARK: Writes

    /// Optimistic and coalesced: the value shows at once; one write per coalesce interval, last value wins.
    public void SetVolume(int value)
    {
        var clamped = Math.Clamp(value, 0, MaxVolume);
        Volume = clamped;
        _pendingVolume = clamped;
        if (_volumeWriter is not null) return;
        _writerGeneration++;
        _volumeWriter = RunVolumeWriterAsync(_writerGeneration);
    }

    private async Task RunVolumeWriterAsync(int generation)
    {
        // Let the synchronous burst that started this writer finish first, so one write carries its last value.
        await Task.Yield();
        while (_writerGeneration == generation && _pendingVolume is int next)
        {
            _pendingVolume = null;
            var ok = await WriteAsync(KefPath.Volume, "value", JsonValue.I32(next));
            if (_writerGeneration != generation) break;
            if (!ok) await RevertVolumeAsync();
            if (_writerGeneration != generation) break;
            await Task.Delay(_coalesceInterval);
        }
        // Only the writer that is still current may clear the field: a stale writer resuming
        // after Stop() must not clobber a live writer's reference.
        if (_writerGeneration == generation) _volumeWriter = null;
    }

    public async Task ToggleMuteAsync()
    {
        var target = !IsMuted;
        IsMuted = target;
        var ok = await WriteAsync(KefPath.Mute, "value", JsonValue.BoolEnvelope(target));
        if (!ok) IsMuted = !target;
    }

    /// Sources that list their controls accept `pause`; AirPlay lists none and only `stop` works
    /// (observed, firmware 2.1.86). Resume happens at the source.
    public Task PlayPauseAsync() => WriteAsync(KefPath.PlayerControl, "activate", JsonValue.Control(NowPlaying.Controls is null ? "stop" : "pause"));
    public Task NextAsync() => WriteAsync(KefPath.PlayerControl, "activate", JsonValue.Control("next"));
    public Task PreviousAsync() => WriteAsync(KefPath.PlayerControl, "activate", JsonValue.Control("previous"));

    /// Power on by writing speakerStatus = powerOn, power off by selecting the `standby` source,
    /// the way KEF Connect does it. The new status arrives through the event queue.
    public Task TogglePowerAsync() => IsStandby
        ? WriteAsync(KefPath.SpeakerStatus, "value", Envelope("kefSpeakerStatus", "powerOn"), trackEcho: false)
        : WriteAsync(KefPath.PhysicalSource, "value", Envelope("kefPhysicalSource", "standby"), trackEcho: false);

    /// Not applied optimistically: the echo IS the state change. Refused during the cooldown;
    /// a successful write starts it (the speaker misbehaves on quick successive switches).
    public async Task SelectSourceAsync(PhysicalSource target)
    {
        if (target == Source || IsSwitchingSource) return;
        var ok = await WriteAsync(KefPath.PhysicalSource, "value", Envelope("kefPhysicalSource", target.Raw), trackEcho: false);
        if (!ok) return;
        IsSwitchingSource = true;
        _sourceCooldown?.Cancel();
        var cts = new CancellationTokenSource();
        _sourceCooldown = cts;
        _ = EndCooldownAsync(cts);
    }

    private async Task EndCooldownAsync(CancellationTokenSource cts)
    {
        try { await Task.Delay(_sourceSwitchCooldown, cts.Token); }
        catch (OperationCanceledException) { return; }
        if (_sourceCooldown != cts) return;
        IsSwitchingSource = false;
        _sourceCooldown = null;
    }

    private static JsonValue Envelope(string type, string value) =>
        JsonValue.Object(("type", JsonValue.String(type)), (type, JsonValue.String(value)));

    /// Records the expected echo, performs the write, reports failure. `trackEcho` is false for
    /// writes that are not applied optimistically (power, source).
    private async Task<bool> WriteAsync(string path, string roles, JsonValue value, bool trackEcho = true)
    {
        if (roles == "value" && trackEcho) Expect(path, value);
        Log.Info($"write {path} roles={roles} value={value}");
        try
        {
            await Api.SetDataAsync(path, roles, value);
            LastError = null;
            return true;
        }
        catch (Exception e)
        {
            if (roles == "value") DiscardExpectedEcho(path, value);
            LastError = $"Write to {path} failed: {e.Message}";
            Log.Error(LastError);
            return false;
        }
    }

    private void Expect(string path, JsonValue value)
    {
        if (!_expectedEchoes.TryGetValue(path, out var list)) _expectedEchoes[path] = list = new();
        list.Add((value, DateTime.UtcNow));
    }

    private void DiscardExpectedEcho(string path, JsonValue value)
    {
        if (!_expectedEchoes.TryGetValue(path, out var pending)) return;
        var index = pending.FindIndex(e => e.Value == value);
        if (index >= 0) pending.RemoveAt(index);
        if (pending.Count == 0) _expectedEchoes.Remove(path);
    }

    private async Task RevertVolumeAsync()
    {
        try
        {
            var json = await Api.GetDataAsync(KefPath.Volume);
            if (json[0]["i32_"].IntValue is long v) Volume = (int)v;
        }
        catch (Exception) { /* keep the optimistic value; the next event corrects it */ }
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `dotnet test tests/KefKit.Tests -v q`
Expected: all PASS. `SetVolumeIsOptimisticClampedAndCoalesced` depends on `Task.Yield()` posting to `SingleThreadContext`, which runs the writer only after the burst finished. If the first assertion sees two writes, the test body is not running on the context: check that the test calls `OnMain`.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): SpeakerStore writes — coalesced volume, echo suppression, mute, transport, power, input cooldown"
```

### Task 9: SpeakerDiscovery

**Files:**
- Create: `apps/windows/src/KefKit/SpeakerDiscovery.cs`
- Test: `apps/windows/tests/KefKit.Tests/SpeakerDiscoveryTests.cs` (ports `SpeakerDiscoveryTests.swift` minus `DottedQuadTests`)
- Ports: `SpeakerDiscovery.swift` (without `BonjourSpeakerLocator`, which is macOS-only; the Windows DNS-SD locator is Plan 2)

**Interfaces:**
- Produces:
  - `sealed record DiscoveredSpeaker(string Host, string Name, string Model)`
  - `interface ISpeakerLocator { IAsyncEnumerable<string> Hosts(CancellationToken ct) }` — yields candidate IPv4 hosts; ends when the search ends.
  - `delegate Task<DiscoveredSpeaker?> SpeakerConfirmer(string host, CancellationToken ct)`
  - `sealed class SpeakerDiscovery : ObservableObject` with `SpeakerDiscovery(ISpeakerLocator locator, SpeakerConfirmer? confirm = null)` (default confirmer: `ConfirmAsync(host, new KefClient(host))`), properties `IReadOnlyList<DiscoveredSpeaker> Speakers` (deduplicated by host, sorted by name, case-insensitive), `bool IsSearching`, `bool HasSearched`; methods `void Start()` (idempotent), `void Stop()`, `static Task<DiscoveredSpeaker?> ConfirmAsync(string host, ISpeakerApi api)` (reads `settings:/deviceName`; null when unreadable; model from `settings:/kef/host/modelName`, `"KEF"` when missing).
  - Same threading contract as `SpeakerStore`.

- [ ] **Step 1: Write the failing tests**

```csharp
using System.Runtime.CompilerServices;

namespace KefKit.Tests;

file sealed class ScriptedLocator(params string[] candidates) : ISpeakerLocator
{
    public async IAsyncEnumerable<string> Hosts([EnumeratorCancellation] CancellationToken ct)
    {
        foreach (var host in candidates) { yield return host; await Task.Yield(); }
    }
}

file sealed class NeverEndingLocator : ISpeakerLocator
{
    public async IAsyncEnumerable<string> Hosts([EnumeratorCancellation] CancellationToken ct)
    {
        await Task.Delay(Timeout.InfiniteTimeSpan, ct);
        yield break;
    }
}

public class SpeakerDiscoveryTests : IDisposable
{
    private readonly SingleThreadContext _main = new();
    public void Dispose() => _main.Dispose();
    private Task OnMain(Func<Task> body) => _main.RunAsync(body);

    [Fact]
    public Task ConfirmedHostsAreListedOnceAndSortedByName() => OnMain(async () =>
    {
        var discovery = new SpeakerDiscovery(new ScriptedLocator("192.168.1.22", "192.168.1.50", "192.168.1.22", "192.168.1.9"),
            (host, _) => Task.FromResult<DiscoveredSpeaker?>(host switch
            {
                "192.168.1.22" => new DiscoveredSpeaker(host, "Living room", "SP4077"),
                "192.168.1.9" => new DiscoveredSpeaker(host, "Desk", "SP4077"),
                _ => null,
            }));
        discovery.Start();
        Assert.True(await Wait.Until(() => !discovery.IsSearching));
        Assert.Equal(new[] { "192.168.1.9", "192.168.1.22" }, discovery.Speakers.Select(s => s.Host));
        Assert.Equal(new[] { "Desk", "Living room" }, discovery.Speakers.Select(s => s.Name));
    });

    [Fact]
    public Task IsSearchingWhileLocatorIsOpenAndStopEndsIt() => OnMain(async () =>
    {
        var discovery = new SpeakerDiscovery(new NeverEndingLocator(), (_, _) => Task.FromResult<DiscoveredSpeaker?>(null));
        Assert.False(discovery.HasSearched);
        discovery.Start();
        await Task.Delay(50);
        Assert.True(discovery.IsSearching);
        Assert.True(discovery.HasSearched);
        discovery.Stop();
        Assert.False(discovery.IsSearching);
        Assert.True(discovery.HasSearched);
    });

    [Fact]
    public Task StartIsIdempotentAndRestartAfterStopWorks() => OnMain(async () =>
    {
        var discovery = new SpeakerDiscovery(new ScriptedLocator("10.0.0.5"),
            (host, _) => Task.FromResult<DiscoveredSpeaker?>(new DiscoveredSpeaker(host, "Office", "SP4077")));
        discovery.Start();
        discovery.Start();
        Assert.True(await Wait.Until(() => !discovery.IsSearching));
        Assert.Single(discovery.Speakers);
        discovery.Stop();
        discovery.Start();
        Assert.True(await Wait.Until(() => !discovery.IsSearching));
        Assert.Single(discovery.Speakers);
    });

    [Fact]
    public Task StopDiscardsAConfirmThatWasAlreadyInFlight() => OnMain(async () =>
    {
        var discovery = new SpeakerDiscovery(new ScriptedLocator("192.168.1.40"), async (host, ct) =>
        {
            await Task.Delay(150, CancellationToken.None);
            return new DiscoveredSpeaker(host, "Late", "SP4077");
        });
        discovery.Start();
        await Task.Delay(30);
        discovery.Stop();
        await Task.Delay(300);
        Assert.Empty(discovery.Speakers);
        Assert.False(discovery.IsSearching);
    });

    [Fact]
    public async Task ConfirmReadsNameAndModelOverApi()
    {
        var api = new FakeApi();
        api.GetResponses[KefPath.DeviceName] = JsonValue.Array(JsonValue.Object(("type", JsonValue.String("string_")), ("string_", JsonValue.String("KEF LSX II LT"))));
        api.GetResponses[KefPath.ModelName] = JsonValue.Array(JsonValue.Object(("type", JsonValue.String("string_")), ("string_", JsonValue.String("SP4077"))));
        Assert.Equal(new DiscoveredSpeaker("192.168.1.22", "KEF LSX II LT", "SP4077"), await SpeakerDiscovery.ConfirmAsync("192.168.1.22", api));
    }

    [Fact]
    public async Task ConfirmReturnsNullWhenNameUnreadable()
    {
        var api = new FakeApi();
        api.GetErrors[KefPath.DeviceName] = KefException.Transport("refused");
        Assert.Null(await SpeakerDiscovery.ConfirmAsync("192.168.1.77", api));
    }

    [Fact]
    public async Task ConfirmFallsBackWhenModelMissing()
    {
        var api = new FakeApi();
        api.GetResponses[KefPath.DeviceName] = JsonValue.Array(JsonValue.Object(("type", JsonValue.String("string_")), ("string_", JsonValue.String("Kitchen"))));
        api.GetErrors[KefPath.ModelName] = KefException.InvalidPath(KefPath.ModelName);
        Assert.Equal(new DiscoveredSpeaker("192.168.1.30", "Kitchen", "KEF"), await SpeakerDiscovery.ConfirmAsync("192.168.1.30", api));
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `dotnet test tests/KefKit.Tests -v q` — build FAILS on `SpeakerDiscovery`.

- [ ] **Step 3: Implement**

```csharp
using CommunityToolkit.Mvvm.ComponentModel;

namespace KefKit;

public sealed record DiscoveredSpeaker(string Host, string Name, string Model);

/// Yields candidate IPv4 hosts that might be KEF speakers. Ends when the search ends.
public interface ISpeakerLocator
{
    IAsyncEnumerable<string> Hosts(CancellationToken ct);
}

public delegate Task<DiscoveredSpeaker?> SpeakerConfirmer(string host, CancellationToken ct);

/// Finds KEF speakers on the LAN: candidates from a locator, each confirmed over the HTTP API.
/// Same threading contract as SpeakerStore. Port of SpeakerDiscovery.swift.
public sealed class SpeakerDiscovery : ObservableObject
{
    private readonly ISpeakerLocator _locator;
    private readonly SpeakerConfirmer _confirm;
    private readonly List<DiscoveredSpeaker> _speakers = new();
    private bool _isSearching;
    private bool _hasSearched;
    private CancellationTokenSource? _cts;
    private int _generation;

    public IReadOnlyList<DiscoveredSpeaker> Speakers => _speakers;
    public bool IsSearching { get => _isSearching; private set => SetProperty(ref _isSearching, value); }
    /// False until the first Start(), so a view can tell "nothing found" from "not searched yet".
    public bool HasSearched { get => _hasSearched; private set => SetProperty(ref _hasSearched, value); }

    public SpeakerDiscovery(ISpeakerLocator locator, SpeakerConfirmer? confirm = null)
    {
        _locator = locator;
        _confirm = confirm ?? ((host, _) => ConfirmAsync(host, new KefClient(host)));
    }

    public void Start()
    {
        if (_cts is not null) return;
        var generation = ++_generation;
        IsSearching = true;
        HasSearched = true;
        _cts = new CancellationTokenSource();
        _ = SearchAsync(generation, _cts.Token);
    }

    public void Stop()
    {
        _generation++;
        _cts?.Cancel();
        _cts = null;
        IsSearching = false;
    }

    private async Task SearchAsync(int generation, CancellationToken ct)
    {
        try
        {
            await foreach (var host in _locator.Hosts(ct))
            {
                if (ct.IsCancellationRequested) break;
                if (_speakers.Any(s => s.Host == host)) continue;
                var speaker = await _confirm(host, ct);
                if (ct.IsCancellationRequested || _generation != generation) return;
                if (speaker is null || _speakers.Any(s => s.Host == speaker.Host)) continue;
                _speakers.Add(speaker);
                _speakers.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.CurrentCultureIgnoreCase));
                OnPropertyChanged(nameof(Speakers));
            }
        }
        catch (OperationCanceledException) { }
        if (_generation == generation)
        {
            IsSearching = false;
            _cts = null;
        }
    }

    /// Reads name and model over the HTTP API. null when the host does not answer as a KEF speaker.
    public static async Task<DiscoveredSpeaker?> ConfirmAsync(string host, ISpeakerApi api)
    {
        string? name;
        try { name = (await api.GetDataAsync(KefPath.DeviceName))[0]["string_"].StringValue; }
        catch (Exception) { return null; }
        if (name is null) return null;
        string model;
        try { model = (await api.GetDataAsync(KefPath.ModelName))[0]["string_"].StringValue ?? "KEF"; }
        catch (Exception) { model = "KEF"; }
        return new DiscoveredSpeaker(host, name, model);
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test tests/KefKit.Tests -v q`, all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): SpeakerDiscovery — locator candidates confirmed over the HTTP API"
```

### Task 10: VolumeStep, ReEnableBudget, MediaKey types

**Files:**
- Create: `apps/windows/src/KefKit/VolumeStep.cs`, `apps/windows/src/KefKit/ReEnableBudget.cs`, `apps/windows/src/KefKit/MediaKey.cs`
- Test: `apps/windows/tests/KefKit.Tests/VolumeStepTests.cs`, `apps/windows/tests/KefKit.Tests/ReEnableBudgetTests.cs`
- Ports: `VolumeStep.swift`, `ReEnableBudget.swift`, `MediaKey.swift` (types only; `MediaKeyDecoder` is macOS-specific and is not ported)

**Interfaces:**
- Produces:
  - `enum VolumeDirection { Up, Down }`; `static class VolumeStep { static (int Lower, int Upper) Range = (1, 10); const int DefaultStep = 2; static int Next(int current, VolumeDirection direction, int step, VolumeLimits limits, int hardMax) }`.
  - `sealed class ReEnableBudget(int limit, TimeSpan window) { bool Allows(DateTime now) }`.
  - `enum MediaKey { VolumeUp, VolumeDown, Mute }`; `readonly record struct MediaKeyPress(MediaKey Key, bool IsRepeat)`. (Plan 2 adds a `Fine` flag for the modifier idea in `docs/ideas/fine-volume-step.md`; not now.)

- [ ] **Step 1: Write the failing tests**

`VolumeStepTests.cs`:
```csharp
namespace KefKit.Tests;

public class VolumeStepTests
{
    private static readonly VolumeLimits None = VolumeLimits.None;

    [Fact]
    public void StepsUpAndDownByTheGivenAmount()
    {
        Assert.Equal(42, VolumeStep.Next(40, VolumeDirection.Up, 2, None, 100));
        Assert.Equal(38, VolumeStep.Next(40, VolumeDirection.Down, 2, None, 100));
        Assert.Equal(45, VolumeStep.Next(40, VolumeDirection.Up, 5, None, 100));
    }

    [Fact]
    public void StopsAtTheSpeakerRange()
    {
        Assert.Equal(0, VolumeStep.Next(1, VolumeDirection.Down, 5, None, 100));
        Assert.Equal(0, VolumeStep.Next(0, VolumeDirection.Down, 5, None, 100));
        Assert.Equal(100, VolumeStep.Next(98, VolumeDirection.Up, 5, None, 100));
        Assert.Equal(60, VolumeStep.Next(58, VolumeDirection.Up, 5, None, 60));
    }

    [Fact]
    public void StopsAtTheConfiguredLimits()
    {
        var limits = new VolumeLimits(10, 60);
        Assert.Equal(10, VolumeStep.Next(12, VolumeDirection.Down, 5, limits, 100));
        Assert.Equal(60, VolumeStep.Next(58, VolumeDirection.Up, 5, limits, 100));
    }

    /// The speaker can already sit outside the limits (the remote does not know about them).
    [Fact]
    public void AVolumeOutsideTheLimitsNeverMovesTheWrongWay()
    {
        var limits = new VolumeLimits(20, 70);
        Assert.Equal(5, VolumeStep.Next(5, VolumeDirection.Down, 2, limits, 100));
        Assert.Equal(20, VolumeStep.Next(5, VolumeDirection.Up, 2, limits, 100));
        Assert.Equal(90, VolumeStep.Next(90, VolumeDirection.Up, 2, limits, 100));
        Assert.Equal(70, VolumeStep.Next(90, VolumeDirection.Down, 2, limits, 100));
    }

    [Fact]
    public void StepIsClampedToTheSettableRange()
    {
        Assert.Equal((1, 10), VolumeStep.Range);
        Assert.Equal(2, VolumeStep.DefaultStep);
        Assert.Equal(41, VolumeStep.Next(40, VolumeDirection.Up, 0, None, 100));
        Assert.Equal(41, VolumeStep.Next(40, VolumeDirection.Up, -3, None, 100));
        Assert.Equal(50, VolumeStep.Next(40, VolumeDirection.Up, 99, None, 100));
    }
}
```

`ReEnableBudgetTests.cs`:
```csharp
namespace KefKit.Tests;

public class ReEnableBudgetTests
{
    private static readonly DateTime Start = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static DateTime At(double seconds) => Start.AddSeconds(seconds);

    [Fact]
    public void AllowsUpToTheLimitInsideTheWindow()
    {
        var budget = new ReEnableBudget(3, TimeSpan.FromSeconds(10));
        Assert.True(budget.Allows(At(0)));
        Assert.True(budget.Allows(At(1)));
        Assert.True(budget.Allows(At(2)));
    }

    [Fact]
    public void RefusesOnceTheLimitIsReached()
    {
        var budget = new ReEnableBudget(2, TimeSpan.FromSeconds(10));
        Assert.True(budget.Allows(At(0)));
        Assert.True(budget.Allows(At(0.01)));
        Assert.False(budget.Allows(At(0.02)));
        Assert.False(budget.Allows(At(9)));
    }

    /// A hook that Windows drops now and then over an evening is normal; only a burst is a runaway loop.
    [Fact]
    public void RefillsWhenTheWindowHasPassed()
    {
        var budget = new ReEnableBudget(2, TimeSpan.FromSeconds(10));
        Assert.True(budget.Allows(At(0)));
        Assert.True(budget.Allows(At(1)));
        Assert.False(budget.Allows(At(2)));
        Assert.True(budget.Allows(At(11.5)));
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on the three types.

- [ ] **Step 3: Implement**

`VolumeStep.cs`:
```csharp
namespace KefKit;

public enum VolumeDirection { Up, Down }

/// One press of a volume hotkey, as a new absolute volume for SpeakerStore.SetVolume.
public static class VolumeStep
{
    /// What Settings offers. A larger step crosses the range too fast under key repeat.
    public static readonly (int Lower, int Upper) Range = (1, 10);
    public const int DefaultStep = 2;

    public static int Next(int current, VolumeDirection direction, int step, VolumeLimits limits, int hardMax)
    {
        var size = Math.Clamp(step, Range.Lower, Range.Upper);
        var target = current + (direction == VolumeDirection.Up ? size : -size);
        var clamped = limits.Clamp(target, hardMax);
        // The speaker can sit outside the limits already; a press may only move towards them.
        return direction == VolumeDirection.Up ? Math.Max(clamped, current) : Math.Min(clamped, current);
    }
}
```

`ReEnableBudget.cs`:
```csharp
namespace KefKit;

/// A rate limit for switching something back on after the system switched it off.
/// On Windows this guards the keyboard hook's re-install path (spec §8.2).
public sealed class ReEnableBudget
{
    private readonly int _limit;
    private readonly TimeSpan _window;
    private readonly List<DateTime> _grants = new();

    public ReEnableBudget(int limit, TimeSpan window) { _limit = limit; _window = window; }

    public bool Allows(DateTime now)
    {
        _grants.RemoveAll(g => now - g >= _window);
        if (_grants.Count >= _limit) return false;
        _grants.Add(now);
        return true;
    }
}
```

`MediaKey.cs`:
```csharp
namespace KefKit;

public enum MediaKey { VolumeUp, VolumeDown, Mute }

/// A decoded hotkey press. The decoder is platform code (the keyboard hook in the app).
public readonly record struct MediaKeyPress(MediaKey Key, bool IsRepeat);
```

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test tests/KefKit.Tests -v q`, all PASS. This completes KefKit.NET: every Swift test file except the two macOS-only groups has a C# counterpart.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): VolumeStep, ReEnableBudget and the MediaKey types complete KefKit.NET"
```

---

## Part B — RoonKit.NET

### Task 11: RoonKit project, SOOD codec and RoonCoreEndpoint

**Files:**
- Create: `apps/windows/src/RoonKit/RoonKit.csproj`, `apps/windows/src/RoonKit/Sood.cs`
- Create: `apps/windows/tests/RoonKit.Tests/RoonKit.Tests.csproj`, `apps/windows/tests/RoonKit.Tests/Fixtures.cs`, `apps/windows/tests/RoonKit.Tests/FixtureLinkTests.cs`
- Test: `apps/windows/tests/RoonKit.Tests/SoodTests.cs` (ports `SoodTests.swift`)
- Modify: `apps/windows/KefNow.sln`
- Ports: `Sood.swift` (codec, endpoint, locator interface; the UDP `SoodLocator` itself is Task 18)

**Interfaces:**
- Produces:
  - `static class Sood { const int Port = 9003; const string MulticastGroup = "239.255.90.90"; const string BroadcastAddress = "255.255.255.255"; const string RoonServiceId = "00720724-5143-4a9b-abac-0e50cba674bb"; static byte[] Query(string? tid = null); static byte[] Encode(char type, IEnumerable<(string Name, string? Value)> props); static SoodMessage? Parse(ReadOnlySpan<byte> data); }`
  - `sealed class SoodMessage(char Type, Dictionary<string, string?> Props)` with indexer `string? this[string key]` (null for missing or null-valued) and `bool Has(string key)`.
  - `sealed record RoonCoreEndpoint(string Host, int HttpPort = 9330, string? CoreId = null, string? Name = null, string? Version = null)` with `const int DefaultPort = 9330`, `static RoonCoreEndpoint? Manual(string address)` (`"host"` or `"host:port"`; null for empty, bad port, or empty host), `static RoonCoreEndpoint? FromMessage(SoodMessage message, string sender)` (null unless type `R`, matching service id and a numeric `http_port`; `_replyaddr` overrides sender), `Uri WebSocketUri` (`ws://host:port/api`), `Uri HttpBase` (`http://host:port`).
  - `interface IRoonCoreLocator { Task<IReadOnlyList<RoonCoreEndpoint>> LocateAsync(TimeSpan timeout, CancellationToken ct = default) }`.

- [ ] **Step 1: Create the projects**

`apps/windows/src/RoonKit/RoonKit.csproj`:
```xml
<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <PackageReference Include="CommunityToolkit.Mvvm" Version="8.*" />
    <ProjectReference Include="../KefKit/KefKit.csproj" />
  </ItemGroup>
</Project>
```

`apps/windows/tests/RoonKit.Tests/RoonKit.Tests.csproj`: same as `KefKit.Tests.csproj` with `RootNamespace` `RoonKit.Tests`, project references to both `../../src/RoonKit/RoonKit.csproj` and `../../src/KefKit/KefKit.csproj`, and the content link `../../../macos/Tests/RoonKitTests/Fixtures/*.json`. `Fixtures.cs` is the Task 1 helper with namespace `RoonKit.Tests`. `FixtureLinkTests.cs` asserts the linked files are exactly `["zones-subscribed"]`.

```bash
cd apps/windows
dotnet sln add src/RoonKit/RoonKit.csproj tests/RoonKit.Tests/RoonKit.Tests.csproj
dotnet test tests/RoonKit.Tests -v q   # 1 test, PASS
```

- [ ] **Step 2: Write the failing SOOD tests**

```csharp
using System.Text;

namespace RoonKit.Tests;

public class SoodTests
{
    /// The bytes a Core sent on 2026-09-15 (property order as observed).
    private static byte[] ObservedResponse() => Sood.Encode('R', new (string, string?)[]
    {
        ("name", "nucbuntu"),
        ("display_version", "2.71 (build 1683) production"),
        ("unique_id", "1ebbcad0-2151-42fa-8bdd-fbab65ed940c"),
        ("service_id", Sood.RoonServiceId),
        ("tcp_port", "9150"),
        ("http_port", "9330"),
        ("https_port", "55420"),
        ("_tid", "7940fc8f-5ec6-44c1-8a2a-a41f039b8d80"),
    });

    private static byte[] Ascii(string text) => Encoding.ASCII.GetBytes(text);

    [Fact]
    public void QueryBytes()
    {
        var data = Sood.Query("abc");
        Assert.Equal(new byte[] { (byte)'S', (byte)'O', (byte)'O', (byte)'D', 0x02, (byte)'Q' }, data[..6]);
        var name = Ascii("query_service_id");
        Assert.Equal(name.Length, data[6]);
        Assert.Equal(name, data[7..(7 + name.Length)]);
        var lengthOffset = 7 + name.Length;
        Assert.Equal(new byte[] { 0x00, (byte)Sood.RoonServiceId.Length }, data[lengthOffset..(lengthOffset + 2)]);
        var message = Sood.Parse(data);
        Assert.Equal('Q', message!.Type);
        Assert.Equal(Sood.RoonServiceId, message["query_service_id"]);
        Assert.Equal("abc", message["_tid"]);
    }

    [Fact]
    public void ParseObservedResponse()
    {
        var message = Sood.Parse(ObservedResponse());
        Assert.Equal('R', message!.Type);
        Assert.Equal("nucbuntu", message["name"]);
        Assert.Equal("9330", message["http_port"]);
        Assert.Equal("1ebbcad0-2151-42fa-8bdd-fbab65ed940c", message["unique_id"]);
        Assert.Equal(8, message.Props.Count);
    }

    [Fact]
    public void ParseNullAndEmptyValues()
    {
        var message = Sood.Parse(Sood.Encode('R', new (string, string?)[] { ("a", null), ("b", "") }));
        Assert.True(message!.Has("a"));
        Assert.Null(message["a"]);
        Assert.Equal("", message["b"]);
    }

    [Fact]
    public void ParseRejectsTruncatedAndForeign()
    {
        var data = ObservedResponse();
        Assert.Null(Sood.Parse(data[..^3]));
        Assert.Null(Sood.Parse(Ascii("SOOD")));
        Assert.Null(Sood.Parse(Ascii("HELLOR")));
    }

    [Fact]
    public void ManualEndpointParsing()
    {
        Assert.Equal(new RoonCoreEndpoint("192.168.1.41", 9330), RoonCoreEndpoint.Manual("192.168.1.41"));
        Assert.Equal(new RoonCoreEndpoint("core.local", 9331), RoonCoreEndpoint.Manual(" core.local:9331 "));
        Assert.Null(RoonCoreEndpoint.Manual(""));
        Assert.Null(RoonCoreEndpoint.Manual("host:notaport"));
        Assert.Null(RoonCoreEndpoint.Manual(":9330"));
    }

    [Fact]
    public void EndpointFromMessage()
    {
        var message = Sood.Parse(ObservedResponse())!;
        var endpoint = RoonCoreEndpoint.FromMessage(message, "192.168.1.41")!;
        Assert.Equal("192.168.1.41", endpoint.Host);
        Assert.Equal(9330, endpoint.HttpPort);
        Assert.Equal("1ebbcad0-2151-42fa-8bdd-fbab65ed940c", endpoint.CoreId);
        Assert.Equal("nucbuntu", endpoint.Name);
        Assert.Equal("2.71 (build 1683) production", endpoint.Version);

        var props = new Dictionary<string, string?>(message.Props) { ["_replyaddr"] = "10.0.0.5" };
        Assert.Equal("10.0.0.5", RoonCoreEndpoint.FromMessage(new SoodMessage('R', props), "192.168.1.41")!.Host);

        props["service_id"] = "something-else";
        Assert.Null(RoonCoreEndpoint.FromMessage(new SoodMessage('R', props), "192.168.1.41"));
        Assert.Null(RoonCoreEndpoint.FromMessage(new SoodMessage('Q', message.Props), "192.168.1.41"));
    }

    [Fact]
    public void Urls()
    {
        var endpoint = new RoonCoreEndpoint("192.168.1.41", 9330);
        Assert.Equal("ws://192.168.1.41:9330/api", endpoint.WebSocketUri.ToString());
        Assert.Equal("http://192.168.1.41:9330", endpoint.HttpBase.ToString().TrimEnd('/'));
    }
}
```

- [ ] **Step 3: Run the tests to verify they fail** — build FAILS on `Sood`.

- [ ] **Step 4: Implement Sood.cs (codec, message, endpoint, locator interface)**

```csharp
using System.Text;

namespace RoonKit;

/// Roon's discovery protocol: a UDP query to a multicast group, unicast replies with a flat
/// property list. Format verified against node-roon-api/sood.js and a live Core (2026-09-15).
public static class Sood
{
    public const int Port = 9003;
    public const string MulticastGroup = "239.255.90.90";
    public const string BroadcastAddress = "255.255.255.255";
    public const string RoonServiceId = "00720724-5143-4a9b-abac-0e50cba674bb";

    /// The query a Core answers. `tid` is echoed back in the response.
    public static byte[] Query(string? tid = null) =>
        Encode('Q', new (string, string?)[] { ("query_service_id", RoonServiceId), ("_tid", tid ?? Guid.NewGuid().ToString("D")) });

    /// "SOOD" 0x02 <type> then, per property: 1 byte name length, name, 2 bytes big-endian value length, value.
    public static byte[] Encode(char type, IEnumerable<(string Name, string? Value)> props)
    {
        var data = new List<byte>(Encoding.ASCII.GetBytes("SOOD")) { 0x02, (byte)type };
        foreach (var (name, value) in props)
        {
            var nameBytes = Encoding.UTF8.GetBytes(name);
            data.Add((byte)nameBytes.Length);
            data.AddRange(nameBytes);
            if (value is null) { data.Add(0xFF); data.Add(0xFF); continue; }
            var valueBytes = Encoding.UTF8.GetBytes(value);
            data.Add((byte)(valueBytes.Length >> 8));
            data.Add((byte)(valueBytes.Length & 0xFF));
            data.AddRange(valueBytes);
        }
        return data.ToArray();
    }

    public static SoodMessage? Parse(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < 6 || !bytes[..4].SequenceEqual(Encoding.ASCII.GetBytes("SOOD")) || bytes[4] != 2) return null;
        var type = (char)bytes[5];
        var props = new Dictionary<string, string?>();
        var pos = 6;
        while (pos < bytes.Length)
        {
            var nameLength = bytes[pos++];
            if (nameLength == 0 || pos + nameLength > bytes.Length) return null;
            var name = Encoding.UTF8.GetString(bytes.Slice(pos, nameLength));
            pos += nameLength;
            if (pos + 2 > bytes.Length) return null;
            var valueLength = bytes[pos] << 8 | bytes[pos + 1];
            pos += 2;
            if (valueLength == 0xFFFF) { props[name] = null; continue; }
            if (pos + valueLength > bytes.Length) return null;
            props[name] = Encoding.UTF8.GetString(bytes.Slice(pos, valueLength));
            pos += valueLength;
        }
        return new SoodMessage(type, props);
    }
}

/// `Q` for a query, `R` for a response. A value is null when the sender encoded it as null (0xFFFF).
public sealed class SoodMessage(char type, Dictionary<string, string?> props)
{
    public char Type { get; } = type;
    public Dictionary<string, string?> Props { get; } = props;
    public string? this[string key] => Props.TryGetValue(key, out var v) ? v : null;
    public bool Has(string key) => Props.ContainsKey(key);
}

/// Where a Roon Core's API lives. From discovery (with identity), or typed by the user.
public sealed record RoonCoreEndpoint(string Host, int HttpPort = RoonCoreEndpoint.DefaultPort, string? CoreId = null, string? Name = null, string? Version = null)
{
    public const int DefaultPort = 9330;

    /// "192.168.1.41" or "core.local:9331"; null for an empty string or a bad port.
    public static RoonCoreEndpoint? Manual(string address)
    {
        var trimmed = address.Trim();
        if (trimmed.Length == 0) return null;
        var colons = trimmed.Count(c => c == ':');
        if (colons == 0) return new RoonCoreEndpoint(trimmed);
        if (colons != 1) return null;
        var colon = trimmed.IndexOf(':');
        var host = trimmed[..colon];
        if (host.Length == 0 || !int.TryParse(trimmed[(colon + 1)..], out var port) || port is < 1 or > 65535) return null;
        return new RoonCoreEndpoint(host, port);
    }

    /// A discovery reply. `sender` is the UDP source address; `_replyaddr` overrides it.
    public static RoonCoreEndpoint? FromMessage(SoodMessage message, string sender)
    {
        if (message.Type != 'R' || message["service_id"] != Sood.RoonServiceId) return null;
        if (!int.TryParse(message["http_port"], out var port)) return null;
        return new RoonCoreEndpoint(message["_replyaddr"] ?? sender, port, message["unique_id"], message["name"], message["display_version"]);
    }

    public Uri WebSocketUri => new($"ws://{Host}:{HttpPort}/api");
    public Uri HttpBase => new($"http://{Host}:{HttpPort}");
}

/// Finds Roon Cores on the LAN. Tests inject a fake; SoodLocator (Task 18) is the real one.
public interface IRoonCoreLocator
{
    Task<IReadOnlyList<RoonCoreEndpoint>> LocateAsync(TimeSpan timeout, CancellationToken ct = default);
}
```

- [ ] **Step 5: Run the tests to verify they pass** — `dotnet test tests/RoonKit.Tests -v q`, all PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): RoonKit project; SOOD codec and Core endpoint"
```

### Task 12: MooMessage and MooException

**Files:**
- Create: `apps/windows/src/RoonKit/MooMessage.cs`
- Test: `apps/windows/tests/RoonKit.Tests/MooMessageTests.cs` (ports `MooMessageTests.swift`)
- Ports: `MooMessage.swift`; `MooError` from `MooSocket.swift`

**Interfaces:**
- Produces:
  - `enum MooVerb { Request, Complete, Continue }` with `static class MooVerbs { string Wire(this MooVerb) → "REQUEST"/"COMPLETE"/"CONTINUE"; MooVerb? Parse(string) }`.
  - `sealed class MooMessage : IEquatable<MooMessage>` with `MooVerb Verb`, `string Name`, `int RequestId`, `byte[]? Body`, `string? ContentType` (`"application/json"` when a body is present and none is given; null without a body), `IReadOnlyDictionary<string, string> Headers` (extras only); constructor `MooMessage(MooVerb verb, string name, int requestId, byte[]? body = null, string? contentType = null, IReadOnlyDictionary<string, string>? headers = null)`; `static Request(string name, int id, JsonValue? json = null)`, `static Complete(string name, int id, JsonValue? json = null)`; `string? Service`, `string? Method` (requests only, split at the first `/`); `JsonValue? JsonBody`; `byte[] Encode()`; `static MooMessage? Parse(ReadOnlySpan<byte> data)` (null for anything the reference parser rejects). Value equality over verb, name, id, body bytes, content type and headers.
  - `enum MooErrorKind { Closed, Timeout, NotConnected, SendFailed, Rejected }`; `sealed class MooException(MooErrorKind kind, string detail) : Exception` with `Kind`, `Detail`.

- [ ] **Step 1: Write the failing tests**

```csharp
using System.Text;
using KefKit;

namespace RoonKit.Tests;

public class MooMessageTests
{
    private static string Text(byte[] data) => Encoding.UTF8.GetString(data);
    private static MooMessage? Parse(string raw) => MooMessage.Parse(Encoding.UTF8.GetBytes(raw));

    [Fact]
    public void EncodeRequestWithoutBody() =>
        Assert.Equal("MOO/1 REQUEST com.roonlabs.registry:1/info\nRequest-Id: 0\n\n",
                     Text(MooMessage.Request("com.roonlabs.registry:1/info", 0).Encode()));

    [Fact]
    public void EncodeRequestWithJsonBody()
    {
        var message = MooMessage.Request("com.roonlabs.transport:2/subscribe_zones", 2, JsonValue.Object(("subscription_key", JsonValue.Number(0))));
        const string body = """{"subscription_key":0}""";
        Assert.Equal("MOO/1 REQUEST com.roonlabs.transport:2/subscribe_zones\nRequest-Id: 2\n"
                     + $"Content-Length: {Encoding.UTF8.GetByteCount(body)}\nContent-Type: application/json\n\n{body}", Text(message.Encode()));
    }

    [Fact]
    public void EncodeCompleteWithoutBody() =>
        Assert.Equal("MOO/1 COMPLETE Success\nRequest-Id: 7\n\n", Text(MooMessage.Complete("Success", 7).Encode()));

    [Fact]
    public void ParseCompleteWithJson()
    {
        const string body = """{"core_id":"1ebbcad0-2151-42fa-8bdd-fbab65ed940c","display_name":"nucbuntu","display_version":"2.71 (build 1683) production"}""";
        var message = Parse($"MOO/1 COMPLETE Success\nRequest-Id: 0\nContent-Length: {Encoding.UTF8.GetByteCount(body)}\nContent-Type: application/json\n\n{body}")!;
        Assert.Equal(MooVerb.Complete, message.Verb);
        Assert.Equal("Success", message.Name);
        Assert.Equal(0, message.RequestId);
        Assert.Equal("nucbuntu", message.JsonBody!.Value["display_name"].StringValue);
        Assert.Null(message.Service);
    }

    [Fact]
    public void ParseContinueRegistered()
    {
        const string body = """{"token":"abc","http_port":9330}""";
        var message = Parse($"MOO/1 CONTINUE Registered\nRequest-Id: 1\nContent-Type: application/json\nContent-Length: {Encoding.UTF8.GetByteCount(body)}\n\n{body}")!;
        Assert.Equal(MooVerb.Continue, message.Verb);
        Assert.Equal("Registered", message.Name);
        Assert.Equal(1, message.RequestId);
        Assert.Equal(9330, message.JsonBody!.Value["http_port"].IntValue);
    }

    [Fact]
    public void ParseInboundPingRequest()
    {
        var message = Parse("MOO/1 REQUEST com.roonlabs.ping:1/ping\nRequest-Id: 3\n\n")!;
        Assert.Equal(MooVerb.Request, message.Verb);
        Assert.Equal("com.roonlabs.ping:1", message.Service);
        Assert.Equal("ping", message.Method);
        Assert.Equal(3, message.RequestId);
        Assert.Null(message.Body);
        Assert.Null(message.JsonBody);
    }

    [Fact]
    public void ParseKeepsExtraHeaders() =>
        Assert.Equal("quiet", Parse("MOO/1 CONTINUE Changed\nRequest-Id: 2\nLogging: quiet\n\n")!.Headers["Logging"]);

    [Fact] public void ParseRejectsMissingRequestId() => Assert.Null(Parse("MOO/1 COMPLETE Success\n\n"));
    [Fact] public void ParseRejectsContentTypeWithoutLength() => Assert.Null(Parse("MOO/1 COMPLETE Success\nRequest-Id: 0\nContent-Type: application/json\n\n{}"));
    [Fact] public void ParseRejectsShortBody() => Assert.Null(Parse("MOO/1 COMPLETE Success\nRequest-Id: 0\nContent-Length: 10\nContent-Type: application/json\n\n{}"));
    [Fact] public void ParseRejectsTrailingDataWithoutLength() => Assert.Null(Parse("MOO/1 COMPLETE Success\nRequest-Id: 0\n\nextra"));

    [Fact]
    public void ParseRejectsBadFirstLine()
    {
        Assert.Null(Parse("HTTP/1.1 200 OK\nRequest-Id: 0\n\n"));
        Assert.Null(MooMessage.Parse(ReadOnlySpan<byte>.Empty));
    }

    [Fact]
    public void EncodeParseRoundTrip()
    {
        var original = MooMessage.Request("com.roonlabs.transport:2/control", 5,
            JsonValue.Object(("zone_or_output_id", JsonValue.String("z1")), ("control", JsonValue.String("playpause"))));
        var parsed = MooMessage.Parse(original.Encode())!;
        Assert.Equal(MooVerb.Request, parsed.Verb);
        Assert.Equal(original.Name, parsed.Name);
        Assert.Equal(5, parsed.RequestId);
        Assert.Equal(original.JsonBody, parsed.JsonBody);
        Assert.Equal(original, parsed);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on `MooMessage`.

- [ ] **Step 3: Implement MooMessage.cs**

```csharp
using System.Text;
using KefKit;

namespace RoonKit;

public enum MooVerb { Request, Complete, Continue }

public static class MooVerbs
{
    public static string Wire(this MooVerb verb) => verb switch
    {
        MooVerb.Request => "REQUEST", MooVerb.Complete => "COMPLETE", MooVerb.Continue => "CONTINUE",
        _ => throw new ArgumentOutOfRangeException(nameof(verb)),
    };

    public static MooVerb? Parse(string text) => text switch
    {
        "REQUEST" => MooVerb.Request, "COMPLETE" => MooVerb.Complete, "CONTINUE" => MooVerb.Continue, _ => null,
    };
}

public enum MooErrorKind { Closed, Timeout, NotConnected, SendFailed, Rejected }

public sealed class MooException(MooErrorKind kind, string detail) : Exception($"{kind}: {detail}")
{
    public MooErrorKind Kind { get; } = kind;
    public string Detail { get; } = detail;
}

/// One frame of Roon's MOO protocol. Wire layout verified against @roonlabs/node-roon-api (2026-09-15):
///     MOO/1 <VERB> <name>\n Request-Id: <n>\n [Content-Length: <bytes>\n Content-Type: application/json\n] \n [body]
public sealed class MooMessage : IEquatable<MooMessage>
{
    public MooVerb Verb { get; }
    public string Name { get; }
    public int RequestId { get; }
    public byte[]? Body { get; }
    public string? ContentType { get; }
    /// Headers other than Request-Id, Content-Length and Content-Type.
    public IReadOnlyDictionary<string, string> Headers { get; }

    public MooMessage(MooVerb verb, string name, int requestId, byte[]? body = null, string? contentType = null,
                      IReadOnlyDictionary<string, string>? headers = null)
    {
        Verb = verb; Name = name; RequestId = requestId; Body = body;
        ContentType = body is null ? null : contentType ?? "application/json";
        Headers = headers ?? new Dictionary<string, string>();
    }

    public static MooMessage Request(string name, int id, JsonValue? json = null) => new(MooVerb.Request, name, id, json?.Encode());
    public static MooMessage Complete(string name, int id, JsonValue? json = null) => new(MooVerb.Complete, name, id, json?.Encode());

    public string? Service => Verb == MooVerb.Request && Name.IndexOf('/') is var i and >= 0 ? Name[..i] : null;
    public string? Method => Verb == MooVerb.Request && Name.IndexOf('/') is var i and >= 0 ? Name[(i + 1)..] : null;

    public JsonValue? JsonBody
    {
        get
        {
            if (Body is null || ContentType != "application/json") return null;
            try { return JsonValue.Parse(Body); } catch (System.Text.Json.JsonException) { return null; }
        }
    }

    public byte[] Encode()
    {
        var header = new StringBuilder($"MOO/1 {Verb.Wire()} {Name}\nRequest-Id: {RequestId}\n");
        if (Body is not null) header.Append($"Content-Length: {Body.Length}\nContent-Type: {ContentType}\n");
        foreach (var (key, value) in Headers.OrderBy(h => h.Key, StringComparer.Ordinal)) header.Append($"{key}: {value}\n");
        header.Append('\n');
        var bytes = Encoding.UTF8.GetBytes(header.ToString());
        return Body is null ? bytes : bytes.Concat(Body).ToArray();
    }

    /// null for: a bad first line, a missing Request-Id, Content-Type without Content-Length, a body
    /// shorter than announced, or trailing bytes after a header block that announces no body.
    public static MooMessage? Parse(ReadOnlySpan<byte> bytes)
    {
        var blank = TerminatorIndex(bytes);
        if (blank < 0) return null;
        var lines = Encoding.UTF8.GetString(bytes[..blank]).Split('\n');
        if (lines.Length == 0) return null;
        var first = lines[0].Split(' ', 3);
        if (first.Length != 3 || !first[0].StartsWith("MOO/") || MooVerbs.Parse(first[1]) is not MooVerb verb || first[2].Length == 0) return null;

        int? requestId = null, contentLength = null;
        string? contentType = null;
        var headers = new Dictionary<string, string>();
        foreach (var line in lines.Skip(1).Where(l => l.Length > 0))
        {
            var colon = line.IndexOf(':');
            if (colon < 0) return null;
            var key = line[..colon];
            var value = line[(colon + 1)..].Trim();
            switch (key)
            {
                case "Request-Id": requestId = int.TryParse(value, out var id) ? id : null; break;
                case "Content-Length": contentLength = int.TryParse(value, out var len) ? len : null; break;
                case "Content-Type": contentType = value; break;
                default: headers[key] = value; break;
            }
        }
        if (requestId is null) return null;

        var bodyStart = blank + 2;
        byte[]? body = null;
        if (contentLength is int length)
        {
            if (contentType is null && length != 0) return null;
            if (bytes.Length - bodyStart < length) return null;
            if (length > 0) body = bytes.Slice(bodyStart, length).ToArray();
        }
        else if (contentType is not null || bodyStart != bytes.Length)
        {
            return null;
        }
        return new MooMessage(verb, first[2], requestId.Value, body, body is null ? null : contentType, headers);
    }

    /// Index of the '\n' that ends the last header line (the next byte is the blank line's '\n').
    private static int TerminatorIndex(ReadOnlySpan<byte> bytes)
    {
        for (var i = 0; i + 1 < bytes.Length; i++)
            if (bytes[i] == 0x0A && bytes[i + 1] == 0x0A) return i;
        return -1;
    }

    public bool Equals(MooMessage? other) =>
        other is not null && Verb == other.Verb && Name == other.Name && RequestId == other.RequestId
        && ContentType == other.ContentType
        && ((Body is null && other.Body is null) || (Body is not null && other.Body is not null && Body.AsSpan().SequenceEqual(other.Body)))
        && Headers.Count == other.Headers.Count && Headers.All(h => other.Headers.TryGetValue(h.Key, out var v) && v == h.Value);
    public override bool Equals(object? obj) => Equals(obj as MooMessage);
    public override int GetHashCode() => HashCode.Combine(Verb, Name, RequestId);
    public override string ToString() => $"{Verb.Wire()} {Name} #{RequestId}" + (Body is null ? "" : $" ({Body.Length} bytes)");
}
```

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test tests/RoonKit.Tests -v q`, all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): MOO frame encode/parse with the reference parser's rejections"
```

### Task 13: IMooSocket, WebSocketMooSocket, FakeMooSocket and MooConnection

**Files:**
- Create: `apps/windows/src/RoonKit/MooSocket.cs`, `apps/windows/src/RoonKit/MooConnection.cs`
- Create: `apps/windows/tests/RoonKit.Tests/FakeMooSocket.cs`, `apps/windows/tests/RoonKit.Tests/Wait.cs` (same as the KefKit one, namespace `RoonKit.Tests`)
- Test: `apps/windows/tests/RoonKit.Tests/MooConnectionTests.cs` (ports `MooConnectionTests.swift`)
- Ports: `MooSocket.swift`, `MooConnection.swift`, `FakeMooSocket.swift`

**Interfaces:**
- Produces:
  - `interface IMooSocket { Task ConnectAsync(CancellationToken ct); Task SendAsync(byte[] data, CancellationToken ct); Task<byte[]> ReceiveAsync(CancellationToken ct); void Close(); }` — `ReceiveAsync` throws `MooException(Closed, …)` once the socket is closed.
  - `delegate IMooSocket MooSocketFactory(Uri url)`.
  - `sealed class WebSocketMooSocket(Uri url) : IMooSocket` over `ClientWebSocket`: binary frames out, text or binary in (frames are reassembled until `EndOfMessage`); `Close()` aborts and disposes.
  - `sealed class MooConnection(IMooSocket socket, TimeSpan? watchdog = null)` (default 45 s), thread-safe (its callers are the session, not the UI thread): `Task StartAsync(CancellationToken ct = default)`, `IAsyncEnumerable<MooMessage> Request(string name, JsonValue? json = null)` (assigns the next id, sends, yields every response with that id; the enumeration ends on `Complete`, on close, or on send failure; an already-closed connection yields nothing), `Task<MooMessage> RequestCompleteAsync(string name, JsonValue? json = null)` (skips `Continue`s; throws `MooException(Closed, CloseReason ?? "connection closed")` if the stream ends first), `void SetWatchdog(bool enabled)`, `void Close(string reason = "closed")`, `bool IsOpen`, `string? CloseReason`. Inbound `REQUEST com.roonlabs.ping:1/ping` → `COMPLETE Success` with the same id; any other inbound request → `COMPLETE InvalidRequest` with body `{"error":"unknown request: <name>"}`. A malformed frame closes with reason `"malformed frame"`. Silence longer than the watchdog closes with reason `"no frames from the core for 45 s"`.
- Tests: `sealed class FakeMooSocket : IMooSocket` — `List<MooMessage> Sent`, `IReadOnlyList<MooMessage> SentRequests` / `SentReplies`, `int ConnectCount`, `bool IsClosed`, `Exception? ConnectError`, `Func<MooMessage, IReadOnlyList<MooMessage>> Responder` (answers each request we send; replies are pushed to the inbound side), `Action? OnConnect`, `void Push(MooMessage)`, `void PushRaw(byte[])`. Inbound frames flow through a `Channel<byte[]>`; `Close()` completes it.

- [ ] **Step 1: Write the fake socket, the Wait helper and the failing tests**

`apps/windows/tests/RoonKit.Tests/FakeMooSocket.cs`:
```csharp
using System.Threading.Channels;
using RoonKit;

namespace RoonKit.Tests;

/// A scripted Core. Responder answers each request we send; Push injects unsolicited frames.
public sealed class FakeMooSocket : IMooSocket
{
    private readonly object _gate = new();
    private readonly Channel<byte[]> _inbound = Channel.CreateUnbounded<byte[]>();
    private readonly List<MooMessage> _sent = new();

    public int ConnectCount { get; private set; }
    public bool IsClosed { get; private set; }
    public Exception? ConnectError { get; set; }
    public Func<MooMessage, IReadOnlyList<MooMessage>> Responder { get; set; } = _ => Array.Empty<MooMessage>();
    public Action? OnConnect { get; set; }

    public IReadOnlyList<MooMessage> Sent { get { lock (_gate) return _sent.ToList(); } }
    public IReadOnlyList<MooMessage> SentRequests => Sent.Where(m => m.Verb == MooVerb.Request).ToList();
    public IReadOnlyList<MooMessage> SentReplies => Sent.Where(m => m.Verb != MooVerb.Request).ToList();

    public Task ConnectAsync(CancellationToken ct)
    {
        Exception? error; Action? hook;
        lock (_gate) { ConnectCount++; error = ConnectError; hook = OnConnect; }
        if (error is not null) throw error;
        hook?.Invoke();
        return Task.CompletedTask;
    }

    public Task SendAsync(byte[] data, CancellationToken ct)
    {
        var message = MooMessage.Parse(data) ?? throw new MooException(MooErrorKind.SendFailed, "unparseable frame");
        IReadOnlyList<MooMessage> replies;
        lock (_gate)
        {
            _sent.Add(message);
            replies = message.Verb == MooVerb.Request ? Responder(message) : Array.Empty<MooMessage>();
        }
        foreach (var reply in replies) Push(reply);
        return Task.CompletedTask;
    }

    public async Task<byte[]> ReceiveAsync(CancellationToken ct)
    {
        try { return await _inbound.Reader.ReadAsync(ct); }
        catch (ChannelClosedException) { throw new MooException(MooErrorKind.Closed, "fake socket closed"); }
    }

    public void Close()
    {
        lock (_gate) IsClosed = true;
        _inbound.Writer.TryComplete();
    }

    public void Push(MooMessage message) => PushRaw(message.Encode());
    public void PushRaw(byte[] data) => _inbound.Writer.TryWrite(data);
}
```

`apps/windows/tests/RoonKit.Tests/MooConnectionTests.cs`:
```csharp
using KefKit;
using RoonKit;

namespace RoonKit.Tests;

public class MooConnectionTests
{
    [Fact]
    public async Task RequestIdsIncrementAndFramesAreSent()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        _ = connection.Request("com.roonlabs.registry:1/info");
        _ = connection.Request("com.roonlabs.registry:1/register", JsonValue.Object(("extension_id", JsonValue.String("x"))));
        Assert.True(await Wait.Until(() => socket.SentRequests.Count == 2));
        Assert.Equal(new[] { 0, 1 }, socket.SentRequests.Select(m => m.RequestId));
        Assert.Equal("x", socket.SentRequests[1].JsonBody!.Value["extension_id"].StringValue);
    }

    [Fact]
    public async Task ResponseRoutedToRequestStreamAndCompletes()
    {
        var socket = new FakeMooSocket
        {
            Responder = request => new[] { MooMessage.Complete("Success", request.RequestId, JsonValue.Object(("core_id", JsonValue.String("c1")))) },
        };
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        var received = new List<MooMessage>();
        await foreach (var m in connection.Request("com.roonlabs.registry:1/info")) received.Add(m);
        Assert.Single(received);
        Assert.Equal("c1", received[0].JsonBody!.Value["core_id"].StringValue);
    }

    [Fact]
    public async Task RequestCompleteSkipsContinues()
    {
        var socket = new FakeMooSocket
        {
            Responder = request => new[] { new MooMessage(MooVerb.Continue, "Progress", request.RequestId), MooMessage.Complete("Success", request.RequestId) },
        };
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        Assert.Equal("Success", (await connection.RequestCompleteAsync("x/y")).Name);
    }

    [Fact]
    public async Task ContinueKeepsStreamOpen()
    {
        var socket = new FakeMooSocket
        {
            Responder = request => new[] { new MooMessage(MooVerb.Continue, "Subscribed", request.RequestId, "{}"u8.ToArray()) },
        };
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        await using var iterator = connection.Request("com.roonlabs.transport:2/subscribe_zones").GetAsyncEnumerator();
        Assert.True(await iterator.MoveNextAsync());
        Assert.Equal("Subscribed", iterator.Current.Name);
        socket.Push(new MooMessage(MooVerb.Continue, "Changed", 0, "{}"u8.ToArray()));
        Assert.True(await iterator.MoveNextAsync());
        Assert.Equal("Changed", iterator.Current.Name);
        connection.Close();
        Assert.False(await iterator.MoveNextAsync());
    }

    [Fact]
    public async Task InboundPingAnswered()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        socket.Push(MooMessage.Request("com.roonlabs.ping:1/ping", 4));
        Assert.True(await Wait.Until(() => socket.SentReplies.Count == 1));
        Assert.Equal(MooMessage.Complete("Success", 4), socket.SentReplies[0]);
    }

    [Fact]
    public async Task UnknownInboundRequestGetsInvalidRequest()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        socket.Push(MooMessage.Request("com.roonlabs.pairing:1/subscribe_pairing", 9, JsonValue.Object(("subscription_key", JsonValue.String("2")))));
        Assert.True(await Wait.Until(() => socket.SentReplies.Count == 1));
        Assert.Equal("InvalidRequest", socket.SentReplies[0].Name);
        Assert.Equal(9, socket.SentReplies[0].RequestId);
        Assert.True(connection.IsOpen);
    }

    [Fact]
    public async Task SocketCloseFinishesOpenStreams()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        var stream = connection.Request("x/y");
        socket.Close(); // the core went away
        var messages = new List<MooMessage>();
        await foreach (var m in stream) messages.Add(m);
        Assert.Empty(messages);
        Assert.True(await Wait.Until(() => !connection.IsOpen));
        Assert.NotNull(connection.CloseReason);
    }

    [Fact]
    public async Task MalformedFrameClosesConnection()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        socket.Push(new MooMessage(MooVerb.Complete, "Success", 0)); // fine
        socket.PushRaw("MOO/1 COMPLETE Success\n\n"u8.ToArray()); // no Request-Id
        Assert.True(await Wait.Until(() => !connection.IsOpen));
        Assert.Equal("malformed frame", connection.CloseReason);
    }

    [Fact]
    public async Task WatchdogClosesSilentSocket()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket, TimeSpan.FromMilliseconds(50));
        await connection.StartAsync();
        Assert.True(await Wait.Until(() => !connection.IsOpen));
        Assert.True(socket.IsClosed);
    }

    [Fact]
    public async Task DisabledWatchdogKeepsSilentSocketOpen()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket, TimeSpan.FromMilliseconds(30));
        await connection.StartAsync();
        connection.SetWatchdog(false);
        await Task.Delay(120);
        Assert.True(connection.IsOpen);
        connection.SetWatchdog(true);
        Assert.True(await Wait.Until(() => !connection.IsOpen));
    }

    [Fact]
    public async Task RequestAfterCloseFinishesImmediately()
    {
        var socket = new FakeMooSocket();
        var connection = new MooConnection(socket);
        await connection.StartAsync();
        connection.Close();
        var count = 0;
        await foreach (var _ in connection.Request("x/y")) count++;
        Assert.Equal(0, count);
        var ex = await Assert.ThrowsAsync<MooException>(() => connection.RequestCompleteAsync("x/y"));
        Assert.Equal(MooErrorKind.Closed, ex.Kind);
        Assert.Equal("closed", ex.Detail);
    }

    [Fact]
    public async Task ConnectFailurePropagates()
    {
        var socket = new FakeMooSocket { ConnectError = new MooException(MooErrorKind.Closed, "refused") };
        var connection = new MooConnection(socket);
        await Assert.ThrowsAsync<MooException>(() => connection.StartAsync());
        Assert.False(connection.IsOpen);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on `IMooSocket`, `MooConnection`.

- [ ] **Step 3: Implement MooSocket.cs**

```csharp
using System.Net.WebSockets;

namespace RoonKit;

/// A framed, bidirectional byte channel to a Core. WebSocketMooSocket is the real one; tests inject a fake.
public interface IMooSocket
{
    Task ConnectAsync(CancellationToken ct);
    Task SendAsync(byte[] data, CancellationToken ct);
    /// One inbound frame. Throws once the socket is closed.
    Task<byte[]> ReceiveAsync(CancellationToken ct);
    void Close();
}

public delegate IMooSocket MooSocketFactory(Uri url);

/// ws://<host>:<port>/api over ClientWebSocket. Frames go out as binary, like the reference
/// client; inbound text and binary frames are treated alike.
public sealed class WebSocketMooSocket(Uri url) : IMooSocket
{
    private readonly ClientWebSocket _socket = new();

    /// ConnectAsync completes the handshake; a refused connection surfaces here as an exception.
    public Task ConnectAsync(CancellationToken ct) => _socket.ConnectAsync(url, ct);

    public Task SendAsync(byte[] data, CancellationToken ct) =>
        _socket.SendAsync(data, WebSocketMessageType.Binary, endOfMessage: true, ct).AsTask();

    public async Task<byte[]> ReceiveAsync(CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        while (true)
        {
            ValueWebSocketReceiveResult result;
            try { result = await _socket.ReceiveAsync(chunk, ct); }
            catch (WebSocketException e) { throw new MooException(MooErrorKind.Closed, e.Message); }
            if (result.MessageType == WebSocketMessageType.Close) throw new MooException(MooErrorKind.Closed, "socket closed by the core");
            buffer.Write(chunk, 0, result.Count);
            if (result.EndOfMessage) return buffer.ToArray();
        }
    }

    public void Close()
    {
        try { _socket.Abort(); } catch (Exception) { /* already gone */ }
        _socket.Dispose();
    }
}
```

- [ ] **Step 4: Implement MooConnection.cs**

```csharp
using System.Threading.Channels;
using KefKit;

namespace RoonKit;

/// One MOO conversation with a Core: numbers our requests, routes each response to the stream
/// that asked for it, answers the Core's own requests (ping), and closes the socket when nothing
/// has arrived for the watchdog interval (the Core pings every few seconds, so silence is a dead link).
/// Thread-safe: the session drives it from background continuations.
public sealed class MooConnection
{
    private readonly IMooSocket _socket;
    private readonly TimeSpan _watchdog;
    private readonly object _gate = new();
    private readonly Dictionary<int, Channel<MooMessage>> _pending = new();
    private int _nextId;
    private CancellationTokenSource? _readCts;
    private CancellationTokenSource? _watchdogCts;
    private bool _watchdogEnabled = true;

    public bool IsOpen { get; private set; }
    public string? CloseReason { get; private set; }

    public MooConnection(IMooSocket socket, TimeSpan? watchdog = null)
    {
        _socket = socket;
        _watchdog = watchdog ?? TimeSpan.FromSeconds(45);
    }

    /// Connects and starts reading. Throws if the socket cannot connect.
    public async Task StartAsync(CancellationToken ct = default)
    {
        if (IsOpen) return;
        await _socket.ConnectAsync(ct);
        CancellationTokenSource readCts;
        lock (_gate)
        {
            IsOpen = true;
            CloseReason = null;
            readCts = _readCts = new CancellationTokenSource();
            ResetWatchdogLocked();
        }
        _ = ReadLoopAsync(readCts.Token);
    }

    /// Sends a request and yields every response with its id. Ends on COMPLETE, on close, or when the send fails.
    public IAsyncEnumerable<MooMessage> Request(string name, JsonValue? json = null)
    {
        var channel = Channel.CreateUnbounded<MooMessage>();
        int id;
        lock (_gate)
        {
            id = _nextId++;
            if (!IsOpen) { channel.Writer.TryComplete(); return channel.Reader.ReadAllAsync(); }
            _pending[id] = channel;
        }
        _ = SendOrCloseAsync(MooMessage.Request(name, id, json).Encode());
        return channel.Reader.ReadAllAsync();
    }

    /// A request that is expected to COMPLETE; intermediate CONTINUEs are skipped.
    public async Task<MooMessage> RequestCompleteAsync(string name, JsonValue? json = null)
    {
        await foreach (var message in Request(name, json))
            if (message.Verb == MooVerb.Complete) return message;
        throw new MooException(MooErrorKind.Closed, CloseReason ?? "connection closed");
    }

    /// The Core only pings a registered extension, so the silence watchdog is paused while a
    /// first-run registration waits for the user to click Enable in Roon.
    public void SetWatchdog(bool enabled)
    {
        lock (_gate)
        {
            _watchdogEnabled = enabled;
            if (enabled) { if (IsOpen) ResetWatchdogLocked(); }
            else { _watchdogCts?.Cancel(); _watchdogCts = null; }
        }
    }

    public void Close(string reason = "closed")
    {
        List<Channel<MooMessage>> open;
        lock (_gate)
        {
            if (!IsOpen) return;
            IsOpen = false;
            CloseReason = reason;
            _watchdogCts?.Cancel(); _watchdogCts = null;
            _readCts?.Cancel(); _readCts = null;
            open = _pending.Values.ToList();
            _pending.Clear();
        }
        _socket.Close();
        foreach (var channel in open) channel.Writer.TryComplete();
    }

    // MARK: Inbound

    private async Task ReadLoopAsync(CancellationToken ct)
    {
        while (IsOpen && !ct.IsCancellationRequested)
        {
            byte[] data;
            try { data = await _socket.ReceiveAsync(ct); }
            catch (OperationCanceledException) { return; }
            catch (Exception e) { Close($"receive failed: {e.Message}"); return; }

            var message = MooMessage.Parse(data);
            if (message is null) { Close("malformed frame"); return; }
            lock (_gate) ResetWatchdogLocked();
            await HandleAsync(message);
        }
    }

    private async Task HandleAsync(MooMessage message)
    {
        switch (message.Verb)
        {
            case MooVerb.Request:
                var reply = message.Name == "com.roonlabs.ping:1/ping"
                    ? MooMessage.Complete("Success", message.RequestId)
                    : MooMessage.Complete("InvalidRequest", message.RequestId,
                        JsonValue.Object(("error", JsonValue.String($"unknown request: {message.Name}"))));
                if (message.Name != "com.roonlabs.ping:1/ping") Log.Info($"unexpected request from core: {message.Name}");
                await SendOrCloseAsync(reply.Encode());
                break;
            case MooVerb.Complete:
            case MooVerb.Continue:
                Channel<MooMessage>? channel;
                lock (_gate)
                {
                    if (!_pending.TryGetValue(message.RequestId, out channel))
                    {
                        Log.Info($"response for unknown request id {message.RequestId}");
                        return;
                    }
                    if (message.Verb == MooVerb.Complete) _pending.Remove(message.RequestId);
                }
                channel.Writer.TryWrite(message);
                if (message.Verb == MooVerb.Complete) channel.Writer.TryComplete();
                break;
        }
    }

    private async Task SendOrCloseAsync(byte[] frame)
    {
        try { await _socket.SendAsync(frame, CancellationToken.None); }
        catch (Exception e) { Close($"send failed: {e.Message}"); }
    }

    /// Call under _gate.
    private void ResetWatchdogLocked()
    {
        _watchdogCts?.Cancel();
        _watchdogCts = null;
        if (!_watchdogEnabled) return;
        var cts = new CancellationTokenSource();
        _watchdogCts = cts;
        _ = WatchdogAsync(cts.Token);
    }

    private async Task WatchdogAsync(CancellationToken ct)
    {
        try { await Task.Delay(_watchdog, ct); }
        catch (OperationCanceledException) { return; }
        Close($"no frames from the core for {_watchdog.TotalSeconds:0} s");
    }
}
```

- [ ] **Step 5: Run the tests to verify they pass** — `dotnet test tests/RoonKit.Tests -v q`, all PASS. `SocketCloseFinishesOpenStreams`: the fake's `Close()` completes the inbound channel, `ReceiveAsync` throws `MooException`, the read loop calls `Close("receive failed: …")`, which completes the pending request channel.

- [ ] **Step 6: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): MOO connection over ClientWebSocket — request routing, ping reply, silence watchdog"
```

### Task 14: Roon models — core, zone state, now playing, zone, zone list

**Files:**
- Create: `apps/windows/src/RoonKit/RoonModels.cs`
- Test: `apps/windows/tests/RoonKit.Tests/RoonZoneTests.cs` (ports `RoonZoneTests.swift`)
- Ports: `RoonModels.swift`

**Interfaces:**
- Produces:
  - `sealed record RoonCore(string Id, string Name, string Version, Uri HttpBase)` with `Uri ImageUrl(string key)` → `<HttpBase>/api/image/<key>?scale=fit&width=300&height=300`.
  - `enum RoonZoneStateKind { Playing, Paused, Loading, Stopped, Unknown }`; `readonly record struct RoonZoneState(RoonZoneStateKind Kind, string Raw)` with statics `Playing`, `Paused`, `Loading`, `Stopped`, `Unknown(string)`, `From(string?)`, and `bool IsActive` (Playing or Loading).
  - `sealed record RoonNowPlaying(string? Title = null, string? Artist = null, string? Album = null, string? ImageKey = null, int? LengthSeconds = null, int? SeekPositionSeconds = null)` with `static RoonNowPlaying FromJson(JsonValue json)` (`three_line.line1/2/3`, fallback `one_line.line1` for the title, `image_key`, `length`, `seek_position`).
  - `sealed record RoonZone(string Id, string DisplayName, RoonZoneState State, bool IsPlayAllowed = false, bool IsPauseAllowed = false, bool IsNextAllowed = false, bool IsPreviousAllowed = false, bool IsSeekAllowed = false, RoonNowPlaying? NowPlaying = null)` with `static RoonZone? FromJson(JsonValue json)` (null without `zone_id`; `display_name` defaults to the id), `bool IsActive`, `int ElapsedMs`, `NowPlaying ToNowPlaying(RoonCore? core)` (Loading counts as Playing; `serviceName "Roon"`, `serviceId "roon"`; controls `pause = IsPauseAllowed || IsPlayAllowed`).
  - `sealed class RoonZoneList : IEquatable<RoonZoneList>` with `Dictionary<string, RoonZone> ById`, constructors `RoonZoneList()`, `RoonZoneList(IEnumerable<RoonZone>)`, `static RoonZoneList FromSubscribed(JsonValue body)`, `void Apply(JsonValue changed)` (handles `zones_removed`, `zones_added`, `zones_changed`, `zones_seek_changed`; seek updates ignore unknown zones and zones without now-playing), `IReadOnlyList<RoonZone> Sorted` (by display name, case-insensitive).

- [ ] **Step 1: Write the failing tests**

```csharp
using KefKit;
using RoonKit;

namespace RoonKit.Tests;

public class RoonZoneTests
{
    public const string KefZoneId = "160186516d8f435ce00790d2034e00fdbf59";
    public static readonly RoonCore Core = new("1ebbcad0-2151-42fa-8bdd-fbab65ed940c", "nucbuntu", "2.71 (build 1683) production", new Uri("http://192.168.1.41:9330"));

    private static RoonZoneList SubscribedList() => RoonZoneList.FromSubscribed(JsonValue.Parse(Fixtures.Load("zones-subscribed")));

    [Fact]
    public void ParsesSubscribedFixture()
    {
        var list = SubscribedList();
        Assert.Equal(2, list.ById.Count);
        var kef = list.ById[KefZoneId];
        Assert.Equal("KEF", kef.DisplayName);
        Assert.Equal(RoonZoneState.Paused, kef.State);
        Assert.True(kef.IsNextAllowed);
        Assert.True(kef.IsPreviousAllowed);
        Assert.True(kef.IsPlayAllowed);
        Assert.False(kef.IsPauseAllowed);
        Assert.True(kef.IsSeekAllowed);
        Assert.Equal("Cat", kef.NowPlaying!.Title);
        Assert.Equal("C418", kef.NowPlaying.Artist);
        Assert.Equal("Minecraft Volume Alpha", kef.NowPlaying.Album);
        Assert.Equal("8f78b7c78c54c1d89b346a9904675a0a", kef.NowPlaying.ImageKey);
        Assert.Equal(186, kef.NowPlaying.LengthSeconds);
        Assert.Equal(39, kef.NowPlaying.SeekPositionSeconds);

        var dining = list.Sorted.First(z => z.DisplayName == "Dining Room");
        Assert.Equal(RoonZoneState.Stopped, dining.State);
        Assert.Null(dining.NowPlaying);
        Assert.Equal(new[] { "Dining Room", "KEF" }, list.Sorted.Select(z => z.DisplayName));
    }

    [Fact]
    public void NowPlayingMapping()
    {
        var kef = SubscribedList().ById[KefZoneId];
        var np = kef.ToNowPlaying(Core);
        Assert.Equal(PlaybackState.Paused, np.State);
        Assert.Equal("Cat", np.Title);
        Assert.Equal("C418", np.Artist);
        Assert.Equal("Minecraft Volume Alpha", np.Album);
        Assert.Equal(186_000, np.DurationMs);
        Assert.Equal(39_000, kef.ElapsedMs);
        Assert.Equal("Roon", np.ServiceName);
        Assert.Equal("roon", np.ServiceId);
        Assert.Equal(new Controls(true, true, true), np.Controls);
        Assert.Equal("http://192.168.1.41:9330/api/image/8f78b7c78c54c1d89b346a9904675a0a?scale=fit&width=300&height=300", np.CoverUrl!.ToString());
        Assert.False(np.IsPhysicalInput);
        Assert.Equal(new TransportAvailability(true, true, true), np.Transport);
    }

    [Fact]
    public void NowPlayingWithoutCoreHasNoCover() => Assert.Null(SubscribedList().ById[KefZoneId].ToNowPlaying(null).CoverUrl);

    [Fact]
    public void LoadingCountsAsPlaying()
    {
        var zone = new RoonZone("z", "Z", RoonZoneState.Loading);
        Assert.True(zone.IsActive);
        Assert.Equal(PlaybackState.Playing, zone.ToNowPlaying(null).State);
        Assert.Equal(PlaybackState.Stopped, new RoonZone("z", "Z", RoonZoneState.Stopped).ToNowPlaying(null).State);
        Assert.Equal(PlaybackState.Unknown("odd"), new RoonZone("z", "Z", RoonZoneState.Unknown("odd")).ToNowPlaying(null).State);
    }

    [Fact]
    public void UnknownStateKeepsRaw()
    {
        Assert.Equal(RoonZoneState.Unknown("odd"), RoonZoneState.From("odd"));
        Assert.Equal(RoonZoneState.Unknown(""), RoonZoneState.From(null));
        Assert.False(RoonZoneState.From("paused").IsActive);
    }

    [Fact]
    public void ZoneWithoutIdIsRejected()
    {
        Assert.Null(RoonZone.FromJson(JsonValue.Object(("display_name", JsonValue.String("no id")))));
        var minimal = RoonZone.FromJson(JsonValue.Object(("zone_id", JsonValue.String("z1"))))!;
        Assert.Equal("z1", minimal.DisplayName);
        Assert.Equal(RoonZoneState.Unknown(""), minimal.State);
        Assert.False(minimal.IsSeekAllowed);
        Assert.Null(minimal.NowPlaying);
    }

    [Fact]
    public void ApplyChangedReplacesZone()
    {
        var list = SubscribedList();
        list.Apply(JsonValue.Parse($$"""
        {"zones_changed":[{"zone_id":"{{KefZoneId}}","display_name":"KEF","state":"playing","is_pause_allowed":true,
          "now_playing":{"three_line":{"line1":"Wet Hands","line2":"C418","line3":"Minecraft Volume Alpha"},"length":90,"seek_position":1}}]}
        """));
        var kef = list.ById[KefZoneId];
        Assert.Equal(RoonZoneState.Playing, kef.State);
        Assert.True(kef.IsPauseAllowed);
        Assert.False(kef.IsNextAllowed); // absent flags reset: the changed zone is a full record
        Assert.Equal("Wet Hands", kef.NowPlaying!.Title);
        Assert.Equal(2, list.ById.Count);
    }

    [Fact]
    public void ApplyAddedAndRemoved()
    {
        var list = SubscribedList();
        list.Apply(JsonValue.Parse($$"""{"zones_added":[{"zone_id":"new","display_name":"Attic","state":"stopped"}],"zones_removed":["{{KefZoneId}}"]}"""));
        Assert.False(list.ById.ContainsKey(KefZoneId));
        Assert.Equal("Attic", list.ById["new"].DisplayName);
        Assert.Equal(new[] { "Attic", "Dining Room" }, list.Sorted.Select(z => z.DisplayName));
    }

    [Fact]
    public void ApplySeekOnlyUpdatesPosition()
    {
        var list = SubscribedList();
        list.Apply(JsonValue.Parse($$"""{"zones_seek_changed":[{"zone_id":"{{KefZoneId}}","seek_position":40,"queue_time_remaining":859},{"zone_id":"missing","seek_position":1}]}"""));
        var kef = list.ById[KefZoneId];
        Assert.Equal(40, kef.NowPlaying!.SeekPositionSeconds);
        Assert.Equal("Cat", kef.NowPlaying.Title);
        Assert.Equal(40_000, kef.ElapsedMs);
        Assert.False(list.ById.ContainsKey("missing"));
    }

    [Fact]
    public void ApplyEmptyChangeIsNoop()
    {
        var list = SubscribedList();
        var before = new RoonZoneList(list.ById.Values);
        list.Apply(JsonValue.Object());
        Assert.Equal(before, list);
    }

    [Fact]
    public void ImageUrl() =>
        Assert.Equal("http://192.168.1.41:9330/api/image/abc?scale=fit&width=300&height=300", Core.ImageUrl("abc").ToString());
}
```

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on `RoonCore`, `RoonZone`, …

- [ ] **Step 3: Implement RoonModels.cs**

```csharp
using KefKit;

namespace RoonKit;

/// A registered Roon Core: identity from registry:1/info, address from the endpoint.
public sealed record RoonCore(string Id, string Name, string Version, Uri HttpBase)
{
    /// Cover art over plain HTTP (verified 2026-09-15: 200 image/jpeg).
    public Uri ImageUrl(string key) => new($"{HttpBase.ToString().TrimEnd('/')}/api/image/{Uri.EscapeDataString(key)}?scale=fit&width=300&height=300");
}

public enum RoonZoneStateKind { Playing, Paused, Loading, Stopped, Unknown }

public readonly record struct RoonZoneState(RoonZoneStateKind Kind, string Raw)
{
    public static readonly RoonZoneState Playing = new(RoonZoneStateKind.Playing, "playing");
    public static readonly RoonZoneState Paused = new(RoonZoneStateKind.Paused, "paused");
    public static readonly RoonZoneState Loading = new(RoonZoneStateKind.Loading, "loading");
    public static readonly RoonZoneState Stopped = new(RoonZoneStateKind.Stopped, "stopped");
    public static RoonZoneState Unknown(string raw) => new(RoonZoneStateKind.Unknown, raw);
    public static RoonZoneState From(string? raw) => raw switch
    {
        "playing" => Playing, "paused" => Paused, "loading" => Loading, "stopped" => Stopped, _ => Unknown(raw ?? ""),
    };
    /// Playing or about to play: Roon holds the speaker.
    public bool IsActive => Kind is RoonZoneStateKind.Playing or RoonZoneStateKind.Loading;
}

public sealed record RoonNowPlaying(string? Title = null, string? Artist = null, string? Album = null, string? ImageKey = null,
                                    int? LengthSeconds = null, int? SeekPositionSeconds = null)
{
    /// three_line is title / artist / album (observed 2026-09-15). Every field optional.
    public static RoonNowPlaying FromJson(JsonValue json)
    {
        var lines = json["three_line"];
        return new RoonNowPlaying(
            Title: lines["line1"].StringValue ?? json["one_line"]["line1"].StringValue,
            Artist: lines["line2"].StringValue,
            Album: lines["line3"].StringValue,
            ImageKey: json["image_key"].StringValue,
            LengthSeconds: (int?)json["length"].IntValue,
            SeekPositionSeconds: (int?)json["seek_position"].IntValue);
    }
}

public sealed record RoonZone(string Id, string DisplayName, RoonZoneState State, bool IsPlayAllowed = false, bool IsPauseAllowed = false,
                              bool IsNextAllowed = false, bool IsPreviousAllowed = false, bool IsSeekAllowed = false, RoonNowPlaying? NowPlaying = null)
{
    /// null without a zone_id; everything else defaults.
    public static RoonZone? FromJson(JsonValue json)
    {
        var id = json["zone_id"].StringValue;
        if (id is null) return null;
        return new RoonZone(id,
            json["display_name"].StringValue ?? id,
            RoonZoneState.From(json["state"].StringValue),
            json["is_play_allowed"].BoolValue ?? false,
            json["is_pause_allowed"].BoolValue ?? false,
            json["is_next_allowed"].BoolValue ?? false,
            json["is_previous_allowed"].BoolValue ?? false,
            json["is_seek_allowed"].BoolValue ?? false,
            json["now_playing"].IsNull ? null : RoonNowPlaying.FromJson(json["now_playing"]));
    }

    public bool IsActive => State.IsActive;
    public int ElapsedMs => (NowPlaying?.SeekPositionSeconds ?? 0) * 1000;

    /// The zone in the app's shared now-playing shape. Loading counts as playing so the widget shows pause while Roon buffers.
    public NowPlaying ToNowPlaying(RoonCore? core)
    {
        var playback = State.Kind switch
        {
            RoonZoneStateKind.Playing or RoonZoneStateKind.Loading => PlaybackState.Playing,
            RoonZoneStateKind.Paused => PlaybackState.Paused,
            RoonZoneStateKind.Stopped => PlaybackState.Stopped,
            _ => PlaybackState.Unknown(State.Raw),
        };
        return new NowPlaying
        {
            State = playback,
            Title = NowPlaying?.Title,
            Artist = NowPlaying?.Artist,
            Album = NowPlaying?.Album,
            CoverUrl = NowPlaying?.ImageKey is string key && core is not null ? core.ImageUrl(key) : null,
            DurationMs = (NowPlaying?.LengthSeconds ?? 0) * 1000,
            ServiceName = "Roon",
            ServiceId = "roon",
            Controls = new Controls(IsPauseAllowed || IsPlayAllowed, IsNextAllowed, IsPreviousAllowed),
        };
    }
}

/// The zones of one Core, kept current from subscribe_zones messages.
public sealed class RoonZoneList : IEquatable<RoonZoneList>
{
    public Dictionary<string, RoonZone> ById { get; } = new();

    public RoonZoneList() { }
    public RoonZoneList(IEnumerable<RoonZone> zones) { foreach (var z in zones) ById[z.Id] = z; }

    /// The Subscribed body: {zones: [Zone]}.
    public static RoonZoneList FromSubscribed(JsonValue body) => new(Zones(body["zones"]));

    /// A Changed body: any of zones_added, zones_changed, zones_removed, zones_seek_changed.
    public void Apply(JsonValue changed)
    {
        foreach (var id in changed["zones_removed"].ArrayItems.Select(v => v.StringValue).OfType<string>()) ById.Remove(id);
        foreach (var zone in Zones(changed["zones_added"]).Concat(Zones(changed["zones_changed"]))) ById[zone.Id] = zone;
        foreach (var seek in changed["zones_seek_changed"].ArrayItems)
        {
            if (seek["zone_id"].StringValue is not string id || !ById.TryGetValue(id, out var zone) || zone.NowPlaying is null) continue;
            ById[id] = zone with { NowPlaying = zone.NowPlaying with { SeekPositionSeconds = (int?)seek["seek_position"].IntValue } };
        }
    }

    public IReadOnlyList<RoonZone> Sorted =>
        ById.Values.OrderBy(z => z.DisplayName, StringComparer.CurrentCultureIgnoreCase).ToList();

    private static IEnumerable<RoonZone> Zones(JsonValue json) => json.ArrayItems.Select(RoonZone.FromJson).OfType<RoonZone>();

    public bool Equals(RoonZoneList? other) =>
        other is not null && ById.Count == other.ById.Count && ById.All(kv => other.ById.TryGetValue(kv.Key, out var z) && z == kv.Value);
    public override bool Equals(object? obj) => Equals(obj as RoonZoneList);
    public override int GetHashCode() => ById.Count;
}
```

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test tests/RoonKit.Tests -v q`, all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): Roon models — core, zones, now playing, zone list merge"
```

### Task 15: RoonExtensionInfo, token stores, RoonEvent, RoonSession

**Files:**
- Create: `apps/windows/src/RoonKit/RoonSession.cs`
- Create: `apps/windows/tests/RoonKit.Tests/ScriptedCore.cs`
- Test: `apps/windows/tests/RoonKit.Tests/RoonSessionTests.cs` (ports `RoonSessionTests.swift`), `apps/windows/tests/RoonKit.Tests/RoonExtensionInfoTests.cs` (new: the hostname rule from spec §5)
- Ports: `RoonSession.swift` (all of it; `UserDefaultsRoonTokenStore` becomes the app's `SettingsRoonTokenStore` in Plan 2 and is not ported here)

**Interfaces:**
- Produces:
  - `sealed record RoonExtensionInfo(string ExtensionId, string DisplayName, string DisplayVersion, string Publisher, string Email)` with `static RoonExtensionInfo KefNow(string version, string os, string hostname)` → `ExtensionId = $"tech.voska.kefnow.{os}.{SanitizeHostname(hostname)}"`, `DisplayName = $"KEF Now ({hostname})"`, publisher `Filip Voska`, email `noreply@local`; `static string SanitizeHostname(string)` (lower-case; every char outside `[a-z0-9]` becomes `-`; runs of `-` collapse; leading/trailing `-` trimmed; empty → `unknown`); `internal JsonValue Registration(string? token)`.
  - `interface IRoonTokenStore { string? Token(string coreId); void Save(string token, string coreId); }`; `sealed class InMemoryRoonTokenStore : IRoonTokenStore` with `IReadOnlyDictionary<string, string> All`, thread-safe.
  - `abstract record RoonEvent` with nested `Searching`, `Connecting(string Host)`, `AwaitingApproval(string CoreName)`, `Registered(RoonCore Core)`, `Zones(RoonZoneList List)`, `ZonesChanged(JsonValue Body)`, `Disconnected(string Reason)`.
  - `sealed class RoonSession` with `const string TransportService = "com.roonlabs.transport:2"`; constructor `RoonSession(RoonExtensionInfo extension, IRoonTokenStore tokens, IRoonCoreLocator locator, MooSocketFactory socketFactory, TimeSpan? approvalGrace = null (1.5 s), TimeSpan? discoveryRetry = null (10 s), TimeSpan? discoveryTimeout = null (2 s), TimeSpan? watchdog = null (45 s), Func<TimeSpan, CancellationToken, Task>? sleep = null)`; `IAsyncEnumerable<RoonEvent> Events(string? manualAddress, CancellationToken ct = default)` (runs until cancelled; the manual `host[:port]` skips discovery); `Task ControlAsync(string zoneId, string command)`, `Task SeekAsync(string zoneId, int seconds)` (both throw `MooException(NotConnected)` without a live connection and `MooException(Rejected, status)` on a non-`Success` reply).
- Tests: `sealed class ScriptedCore` (from the 2026-09-15 transcript): `const string CoreId`, `const string Token`, `FakeMooSocket Socket`, `bool AcceptTokens = true`, `string ControlStatus = "Success"`, `void Approve()`, `bool HasPendingRegister`, `MooMessage Registered(int id)`; answers `info`, `register` (immediately with a valid token, otherwise after `Approve()`), `subscribe_zones` with the fixture, `control`/`seek` with `ControlStatus`. Also `sealed class FixedLocator(params RoonCoreEndpoint[] endpoints) : IRoonCoreLocator` with `int Calls`, and `sealed class EventCollector` with `Add`, `IReadOnlyList<RoonEvent> All`, `bool Any<T>()`.

- [ ] **Step 1: Write ScriptedCore and the failing tests**

`apps/windows/tests/RoonKit.Tests/ScriptedCore.cs`:
```csharp
using KefKit;
using RoonKit;

namespace RoonKit.Tests;

public sealed class ScriptedCore
{
    public const string CoreId = "1ebbcad0-2151-42fa-8bdd-fbab65ed940c";
    public const string Token = "b95515f8-10cf-42c2-82cf-a6f045b06000";
    public FakeMooSocket Socket { get; } = new();
    private readonly object _gate = new();
    private int? _pendingRegister;
    public bool AcceptTokens { get; set; } = true;
    public string ControlStatus { get; set; } = "Success";

    public ScriptedCore(byte[] zonesFixture)
    {
        Socket.Responder = request =>
        {
            switch (request.Name)
            {
                case "com.roonlabs.registry:1/info":
                    return new[] { MooMessage.Complete("Success", request.RequestId, JsonValue.Object(
                        ("core_id", JsonValue.String(CoreId)), ("display_name", JsonValue.String("nucbuntu")),
                        ("display_version", JsonValue.String("2.71 (build 1683) production")))) };
                case "com.roonlabs.registry:1/register":
                    if (AcceptTokens && request.JsonBody?["token"].StringValue == Token) return new[] { Registered(request.RequestId) };
                    lock (_gate) _pendingRegister = request.RequestId;
                    return Array.Empty<MooMessage>();
                case "com.roonlabs.transport:2/subscribe_zones":
                    return new[] { new MooMessage(MooVerb.Continue, "Subscribed", request.RequestId, zonesFixture) };
                case "com.roonlabs.transport:2/control":
                case "com.roonlabs.transport:2/seek":
                    return new[] { MooMessage.Complete(ControlStatus, request.RequestId) };
                default:
                    return new[] { MooMessage.Complete("InvalidRequest", request.RequestId) };
            }
        };
    }

    public MooMessage Registered(int id) => new(MooVerb.Continue, "Registered", id, JsonValue.Object(
        ("core_id", JsonValue.String(CoreId)), ("display_name", JsonValue.String("nucbuntu")), ("token", JsonValue.String(Token)),
        ("provided_services", JsonValue.Array(JsonValue.String("com.roonlabs.transport:2"))), ("http_port", JsonValue.Number(9330))).Encode());

    /// The user clicked Enable in Roon → Settings → Extensions.
    public void Approve()
    {
        int? id;
        lock (_gate) { id = _pendingRegister; _pendingRegister = null; }
        if (id is int pending) Socket.Push(Registered(pending));
    }

    public bool HasPendingRegister { get { lock (_gate) return _pendingRegister is not null; } }
}

public sealed class FixedLocator(params RoonCoreEndpoint[] endpoints) : IRoonCoreLocator
{
    private int _calls;
    public int Calls => _calls;
    public Task<IReadOnlyList<RoonCoreEndpoint>> LocateAsync(TimeSpan timeout, CancellationToken ct = default)
    {
        Interlocked.Increment(ref _calls);
        return Task.FromResult<IReadOnlyList<RoonCoreEndpoint>>(endpoints);
    }
}

public sealed class EventCollector
{
    private readonly object _gate = new();
    private readonly List<RoonEvent> _events = new();
    public void Add(RoonEvent e) { lock (_gate) _events.Add(e); }
    public IReadOnlyList<RoonEvent> All { get { lock (_gate) return _events.ToList(); } }
    public bool Any<T>() where T : RoonEvent => All.OfType<T>().Any();
}
```

`apps/windows/tests/RoonKit.Tests/RoonExtensionInfoTests.cs`:
```csharp
using RoonKit;

namespace RoonKit.Tests;

public class RoonExtensionInfoTests
{
    [Fact]
    public void IdentityIsPerPlatformAndMachine()
    {
        var info = RoonExtensionInfo.KefNow("0.1.0", "windows", "DESK-PC");
        Assert.Equal("tech.voska.kefnow.windows.desk-pc", info.ExtensionId);
        Assert.Equal("KEF Now (DESK-PC)", info.DisplayName);
        Assert.Equal("Filip Voska", info.Publisher);
        Assert.Equal("noreply@local", info.Email);
        Assert.Equal("tech.voska.kefnow.macos.filips-macbook-pro", RoonExtensionInfo.KefNow("0.1.0", "macos", "Filips-MacBook-Pro").ExtensionId);
    }

    [Theory]
    [InlineData("DESK-PC", "desk-pc")]
    [InlineData("Filip's MacBook Pro", "filip-s-macbook-pro")]
    [InlineData("  weird__name!!  ", "weird-name")]
    [InlineData("", "unknown")]
    [InlineData("---", "unknown")]
    public void HostnameIsReducedToTheAllowedAlphabet(string input, string expected) =>
        Assert.Equal(expected, RoonExtensionInfo.SanitizeHostname(input));
}
```

`apps/windows/tests/RoonKit.Tests/RoonSessionTests.cs` — the complete port. The first two tests are shown in full; the rest follow the same shape and are listed with their assertions.

```csharp
using KefKit;
using RoonKit;

namespace RoonKit.Tests;

public class RoonSessionTests
{
    public static readonly RoonCoreEndpoint Endpoint = new("192.168.1.41", 9330, ScriptedCore.CoreId, "nucbuntu");
    public static RoonExtensionInfo Extension => RoonExtensionInfo.KefNow("0.1.0", "windows", "desk-pc");

    /// Short sleeps (the approval grace) run for real; long discovery and backoff waits are recorded and skipped.
    public static Func<TimeSpan, CancellationToken, Task> RecordingSleep(List<TimeSpan> sleeps) => async (d, ct) =>
    {
        lock (sleeps) sleeps.Add(d);
        if (d < TimeSpan.FromSeconds(2)) await Task.Delay(d, ct); else await Task.Yield();
    };

    private static RoonSession MakeSession(ScriptedCore core, IRoonTokenStore tokens, IRoonCoreLocator? locator = null,
                                           List<TimeSpan>? sleeps = null, TimeSpan? grace = null) =>
        new(Extension, tokens, locator ?? new FixedLocator(Endpoint), _ => core.Socket,
            approvalGrace: grace ?? TimeSpan.FromSeconds(1), sleep: RecordingSleep(sleeps ?? new List<TimeSpan>()));

    private static (EventCollector Events, CancellationTokenSource Cts) Collect(RoonSession session, string? manual = null)
    {
        var events = new EventCollector();
        var cts = new CancellationTokenSource();
        _ = Task.Run(async () =>
        {
            try { await foreach (var e in session.Events(manual, cts.Token)) events.Add(e); }
            catch (OperationCanceledException) { }
        });
        return (events, cts);
    }

    private static IRoonTokenStore KnownToken() => new InMemoryRoonTokenStore(new Dictionary<string, string> { [ScriptedCore.CoreId] = ScriptedCore.Token });

    [Fact]
    public async Task TokenPathRegistersAndSubscribes()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = MakeSession(core, KnownToken());
        var (events, cts) = Collect(session);
        using var _ = cts;
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            var expectedCore = new RoonCore(ScriptedCore.CoreId, "nucbuntu", "2.71 (build 1683) production", new Uri("http://192.168.1.41:9330"));
            Assert.Equal(new RoonEvent[] { new RoonEvent.Connecting("192.168.1.41"), new RoonEvent.Registered(expectedCore) }, events.All.Take(2));
            var zones = Assert.IsType<RoonEvent.Zones>(events.All[2]);
            Assert.Equal(new[] { "Dining Room", "KEF" }, zones.List.Sorted.Select(z => z.DisplayName));
            Assert.False(events.Any<RoonEvent.AwaitingApproval>());

            var register = core.Socket.SentRequests.First(r => r.Name == "com.roonlabs.registry:1/register").JsonBody!.Value;
            Assert.Equal(ScriptedCore.Token, register["token"].StringValue);
            Assert.Equal("tech.voska.kefnow.windows.desk-pc", register["extension_id"].StringValue);
            Assert.Equal("KEF Now (desk-pc)", register["display_name"].StringValue);
            Assert.Equal(JsonValue.Array(JsonValue.String("com.roonlabs.transport:2")), register["required_services"]);
            Assert.Equal(JsonValue.Array(JsonValue.String("com.roonlabs.ping:1")), register["provided_services"]);
            var subscribe = core.Socket.SentRequests.First(r => r.Name == "com.roonlabs.transport:2/subscribe_zones").JsonBody!.Value;
            Assert.Equal(0, subscribe["subscription_key"].IntValue);
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task NoTokenEmitsAwaitingApprovalThenRegistered()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var tokens = new InMemoryRoonTokenStore();
        var session = MakeSession(core, tokens, grace: TimeSpan.FromMilliseconds(1));
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.All.Contains(new RoonEvent.AwaitingApproval("nucbuntu"))));
            Assert.True(core.HasPendingRegister);
            core.Approve();
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Registered>()));
            Assert.Equal(new Dictionary<string, string> { [ScriptedCore.CoreId] = ScriptedCore.Token }, tokens.All);
        }
        finally { cts.Cancel(); }
    }

    // The remaining ten tests are in Appendix A at the end of this plan; paste them here.
}
```

Write all twelve tests before Step 2: the two above plus the ten in Appendix A.

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on `RoonSession`, `RoonExtensionInfo`, `RoonEvent`.

- [ ] **Step 3: Implement RoonSession.cs**

```csharp
using System.Text;
using System.Threading.Channels;
using KefKit;

namespace RoonKit;

/// What Roon shows in Settings → Extensions. Per platform and per machine (spec §5).
public sealed record RoonExtensionInfo(string ExtensionId, string DisplayName, string DisplayVersion, string Publisher, string Email)
{
    public static RoonExtensionInfo KefNow(string version, string os, string hostname) =>
        new($"tech.voska.kefnow.{os}.{SanitizeHostname(hostname)}", $"KEF Now ({hostname})", version, "Filip Voska", "noreply@local");

    /// Lower-case, [a-z0-9-] only, no repeated or edge hyphens; "unknown" when nothing is left.
    public static string SanitizeHostname(string hostname)
    {
        var sb = new StringBuilder();
        foreach (var c in hostname.ToLowerInvariant())
        {
            if (c is >= 'a' and <= 'z' or >= '0' and <= '9') sb.Append(c);
            else if (sb.Length > 0 && sb[^1] != '-') sb.Append('-');
        }
        var result = sb.ToString().Trim('-');
        return result.Length == 0 ? "unknown" : result;
    }

    /// The registry:1/register body. token is the one saved for this Core, if any.
    internal JsonValue Registration(string? token)
    {
        var entries = new List<(string, JsonValue)>
        {
            ("extension_id", JsonValue.String(ExtensionId)),
            ("display_name", JsonValue.String(DisplayName)),
            ("display_version", JsonValue.String(DisplayVersion)),
            ("publisher", JsonValue.String(Publisher)),
            ("email", JsonValue.String(Email)),
            ("required_services", JsonValue.Array(JsonValue.String(RoonSession.TransportService))),
            ("optional_services", JsonValue.Array()),
            ("provided_services", JsonValue.Array(JsonValue.String("com.roonlabs.ping:1"))),
        };
        if (token is not null) entries.Add(("token", JsonValue.String(token)));
        return JsonValue.Object(entries.ToArray());
    }
}

/// Pairing tokens, one per Core id. Presenting a saved token skips the approval step.
public interface IRoonTokenStore
{
    string? Token(string coreId);
    void Save(string token, string coreId);
}

public sealed class InMemoryRoonTokenStore : IRoonTokenStore
{
    private readonly object _gate = new();
    private readonly Dictionary<string, string> _tokens;
    public InMemoryRoonTokenStore(IDictionary<string, string>? tokens = null) => _tokens = tokens is null ? new() : new(tokens);
    public string? Token(string coreId) { lock (_gate) return _tokens.TryGetValue(coreId, out var t) ? t : null; }
    public void Save(string token, string coreId) { lock (_gate) _tokens[coreId] = token; }
    public IReadOnlyDictionary<string, string> All { get { lock (_gate) return new Dictionary<string, string>(_tokens); } }
}

public abstract record RoonEvent
{
    public sealed record Searching : RoonEvent;
    public sealed record Connecting(string Host) : RoonEvent;
    public sealed record AwaitingApproval(string CoreName) : RoonEvent;
    public sealed record Registered(RoonCore Core) : RoonEvent;
    public sealed record Zones(RoonZoneList List) : RoonEvent;
    public sealed record ZonesChanged(JsonValue Body) : RoonEvent;
    public sealed record Disconnected(string Reason) : RoonEvent;
}

/// Discover → connect → register → subscribe to zones, forever, with the EventLoop backoff.
/// One session serves one Core at a time; ControlAsync/SeekAsync act on the live connection.
public sealed class RoonSession
{
    public const string TransportService = "com.roonlabs.transport:2";

    private readonly RoonExtensionInfo _extension;
    private readonly IRoonTokenStore _tokens;
    private readonly IRoonCoreLocator _locator;
    private readonly MooSocketFactory _socketFactory;
    private readonly TimeSpan _approvalGrace, _discoveryRetry, _discoveryTimeout, _watchdog;
    private readonly Func<TimeSpan, CancellationToken, Task> _sleep;
    private volatile MooConnection? _connection;

    public RoonSession(RoonExtensionInfo extension, IRoonTokenStore tokens, IRoonCoreLocator locator, MooSocketFactory socketFactory,
                       TimeSpan? approvalGrace = null, TimeSpan? discoveryRetry = null, TimeSpan? discoveryTimeout = null,
                       TimeSpan? watchdog = null, Func<TimeSpan, CancellationToken, Task>? sleep = null)
    {
        _extension = extension; _tokens = tokens; _locator = locator; _socketFactory = socketFactory;
        _approvalGrace = approvalGrace ?? TimeSpan.FromSeconds(1.5);
        _discoveryRetry = discoveryRetry ?? TimeSpan.FromSeconds(10);
        _discoveryTimeout = discoveryTimeout ?? TimeSpan.FromSeconds(2);
        _watchdog = watchdog ?? TimeSpan.FromSeconds(45);
        _sleep = sleep ?? ((d, ct) => Task.Delay(d, ct));
    }

    /// Runs until cancelled. manualAddress (host[:port]) skips discovery.
    public IAsyncEnumerable<RoonEvent> Events(string? manualAddress, CancellationToken ct = default)
    {
        var channel = Channel.CreateUnbounded<RoonEvent>();
        _ = RunAsync(manualAddress, channel.Writer, ct);
        return channel.Reader.ReadAllAsync(ct);
    }

    public Task ControlAsync(string zoneId, string command) =>
        TransportAsync("control", JsonValue.Object(("zone_or_output_id", JsonValue.String(zoneId)), ("control", JsonValue.String(command))));

    public Task SeekAsync(string zoneId, int seconds) =>
        TransportAsync("seek", JsonValue.Object(("zone_or_output_id", JsonValue.String(zoneId)), ("how", JsonValue.String("absolute")), ("seconds", JsonValue.Number(seconds))));

    private async Task TransportAsync(string method, JsonValue json)
    {
        var connection = _connection;
        if (connection is null || !connection.IsOpen) throw new MooException(MooErrorKind.NotConnected, "not connected");
        var reply = await connection.RequestCompleteAsync($"{TransportService}/{method}", json);
        if (reply.Name != "Success") throw new MooException(MooErrorKind.Rejected, reply.Name);
    }

    // MARK: Loop

    private async Task RunAsync(string? manualAddress, ChannelWriter<RoonEvent> emit, CancellationToken ct)
    {
        try
        {
            var backoff = 1;
            while (!ct.IsCancellationRequested)
            {
                var endpoint = await FindEndpointAsync(manualAddress, emit, ct);
                if (endpoint is null) return;
                emit.TryWrite(new RoonEvent.Connecting(endpoint.Host));
                var reason = await ServeAsync(endpoint, emit, ct);
                _connection = null;
                if (ct.IsCancellationRequested) return;
                emit.TryWrite(new RoonEvent.Disconnected(reason));
                await _sleep(TimeSpan.FromSeconds(backoff), ct);
                backoff = Math.Min(backoff * 2, 15);
            }
        }
        catch (OperationCanceledException) { }
        finally { emit.TryComplete(); }
    }

    /// The manual endpoint, or the first Core that answers discovery; emits Searching and retries until then.
    private async Task<RoonCoreEndpoint?> FindEndpointAsync(string? manualAddress, ChannelWriter<RoonEvent> emit, CancellationToken ct)
    {
        if (manualAddress is not null && RoonCoreEndpoint.Manual(manualAddress) is RoonCoreEndpoint manual) return manual;
        while (!ct.IsCancellationRequested)
        {
            var found = await _locator.LocateAsync(_discoveryTimeout, ct);
            if (found.Count > 0) return found[0];
            emit.TryWrite(new RoonEvent.Searching());
            await _sleep(_discoveryRetry, ct);
        }
        return null;
    }

    /// One connection's lifetime. Returns the reason it ended.
    private async Task<string> ServeAsync(RoonCoreEndpoint endpoint, ChannelWriter<RoonEvent> emit, CancellationToken ct)
    {
        var connection = new MooConnection(_socketFactory(endpoint.WebSocketUri), _watchdog);
        try { await connection.StartAsync(ct); }
        catch (Exception e) { return $"connect failed: {e.Message}"; }
        _connection = connection;
        using var closeOnExit = ct.Register(() => connection.Close("session ended"));
        try
        {
            // 1. Who is this?
            MooMessage info;
            try { info = await connection.RequestCompleteAsync("com.roonlabs.registry:1/info"); }
            catch (MooException) { return connection.CloseReason ?? "no answer to registry info"; }
            if (info.Name != "Success" || info.JsonBody?["core_id"].StringValue is not string coreId)
                return connection.CloseReason ?? "no answer to registry info";
            var coreName = info.JsonBody.Value["display_name"].StringValue ?? endpoint.Name ?? endpoint.Host;
            var version = info.JsonBody.Value["display_version"].StringValue ?? endpoint.Version ?? "";

            // 2. Register; without a saved token this waits for the user to enable us in Roon.
            // Not `await using`: WatchUnregisterAsync keeps a MoveNextAsync pending on this enumerator, and disposing an
            // async iterator mid-MoveNext throws. connection.Close() completes the channel and ends both readers.
            var register = connection.Request("com.roonlabs.registry:1/register", _extension.Registration(_tokens.Token(coreId))).GetAsyncEnumerator(ct);
            using var graceCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            _ = GraceAsync(coreName, emit, graceCts.Token);
            connection.SetWatchdog(false); // no pings arrive before the user enables the extension
            if (!await register.MoveNextAsync()) { graceCts.Cancel(); return connection.CloseReason ?? "connection closed before registration"; }
            graceCts.Cancel();
            connection.SetWatchdog(true);
            var registered = register.Current;
            if (registered.Name != "Registered") return $"registration refused: {registered.Name}";
            if (registered.JsonBody?["token"].StringValue is string token) _tokens.Save(token, coreId);
            emit.TryWrite(new RoonEvent.Registered(new RoonCore(coreId, coreName, version, endpoint.HttpBase)));
            // Anything further on the register request (an unregistration) ends this connection.
            _ = WatchUnregisterAsync(register, connection);

            // 3. Zones, until the connection dies.
            await foreach (var message in connection.Request($"{TransportService}/subscribe_zones", JsonValue.Object(("subscription_key", JsonValue.Number(0)))).WithCancellation(ct))
            {
                switch (message.Name)
                {
                    case "Subscribed": emit.TryWrite(new RoonEvent.Zones(RoonZoneList.FromSubscribed(message.JsonBody ?? JsonValue.Null))); break;
                    case "Changed": if (message.JsonBody is JsonValue body) emit.TryWrite(new RoonEvent.ZonesChanged(body)); break;
                    default:
                        Log.Info($"subscribe_zones: {message.Name}");
                        if (message.Verb == MooVerb.Complete) return $"zone subscription ended: {message.Name}";
                        break;
                }
            }
            return connection.CloseReason ?? "connection closed";
        }
        finally { connection.Close("session ended"); }
    }

    private async Task GraceAsync(string coreName, ChannelWriter<RoonEvent> emit, CancellationToken ct)
    {
        try { await _sleep(_approvalGrace, ct); } catch (OperationCanceledException) { return; }
        if (!ct.IsCancellationRequested) emit.TryWrite(new RoonEvent.AwaitingApproval(coreName));
    }

    private static async Task WatchUnregisterAsync(IAsyncEnumerator<MooMessage> register, MooConnection connection)
    {
        try { if (await register.MoveNextAsync()) connection.Close("unregistered by the core"); }
        catch (Exception) { /* the stream ended with the connection */ }
    }
}
```

Two details worth a comment in the code: `_connection` is `volatile` because `ControlAsync` reads it from the UI thread while the loop writes it from a continuation; and `register` is a single enumerator shared between the registration step and the unregister watch, which is the same shape as the Swift `iterator`.

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test tests/RoonKit.Tests -v q`, all PASS. `PendingApprovalOutlivesWatchdog` fails if `SetWatchdog(false)` is called after `MoveNextAsync` instead of before it.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): RoonSession — discover, register with per-machine identity, subscribe zones, reconnect"
```

### Task 16: RoonStore

**Files:**
- Create: `apps/windows/src/RoonKit/RoonStore.cs`
- Create: `apps/windows/tests/RoonKit.Tests/SingleThreadContext.cs` (copy of the KefKit one, namespace `RoonKit.Tests`)
- Test: `apps/windows/tests/RoonKit.Tests/RoonStoreTests.cs` (ports `RoonStoreTests.swift`)
- Ports: `RoonStore.swift`

**Interfaces:**
- Produces:
  - `abstract record RoonConnection` with nested `Off`, `Searching`, `Connecting(string Host)`, `AwaitingApproval(string CoreName)`, `Connected(string CoreName)`, `Reconnecting(string Reason)`.
  - `sealed class RoonStore(RoonSession session) : ObservableObject` — same threading contract as `SpeakerStore`. Properties: `RoonConnection Connection` (starts `Off`), `RoonCore? Core`, `IReadOnlyList<RoonZone> Zones` (sorted), `string? SelectedZoneId` (settable; persistence is the caller's), `RoonZone? SelectedZone` (non-null only while `Connected` and the id is in the list), `string? LastError`, `bool IsActive`, `string StatusText` (the six strings from `RoonStore.swift`). Methods: `void Start(string? manualAddress)`, `void Stop()`, `void Restart(string? manualAddress)`, `Task PlayPauseAsync()`, `Task NextAsync()`, `Task PreviousAsync()`, `Task SeekAsync(int ms)` (applies the position locally first; `"Roon seek failed: no seekable zone"` without one). Control failures set `LastError = $"Roon {command} failed: {detail}"` where detail is the rejected status, `"not connected"`, `"no zone available"`, or the close reason.

- [ ] **Step 1: Write the failing tests**

```csharp
using KefKit;
using RoonKit;

namespace RoonKit.Tests;

public class RoonStoreTests : IDisposable
{
    private readonly SingleThreadContext _main = new();
    public void Dispose() => _main.Dispose();
    private Task OnMain(Func<Task> body) => _main.RunAsync(body);

    private static RoonStore MakeStore(ScriptedCore core, IDictionary<string, string>? tokens = null, IRoonCoreLocator? locator = null)
    {
        var known = tokens ?? new Dictionary<string, string> { [ScriptedCore.CoreId] = ScriptedCore.Token };
        var session = new RoonSession(RoonSessionTests.Extension, new InMemoryRoonTokenStore(known),
            locator ?? new FixedLocator(RoonSessionTests.Endpoint), _ => core.Socket,
            approvalGrace: TimeSpan.FromMilliseconds(1), sleep: RoonSessionTests.RecordingSleep(new List<TimeSpan>()));
        return new RoonStore(session);
    }

    private static int SubscribeId(ScriptedCore core) => core.Socket.SentRequests.First(r => r.Name.EndsWith("subscribe_zones")).RequestId;

    [Fact]
    public Task EventsDriveState() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        Assert.Equal(new RoonConnection.Off(), store.Connection);
        Assert.False(store.IsActive);
        store.Start(null);
        try
        {
            Assert.True(store.IsActive);
            Assert.True(await Wait.Until(() => store.Zones.Count == 2));
            Assert.Equal(new RoonConnection.Connected("nucbuntu"), store.Connection);
            Assert.Equal(ScriptedCore.CoreId, store.Core!.Id);
            Assert.Equal(new[] { "Dining Room", "KEF" }, store.Zones.Select(z => z.DisplayName));
            Assert.Equal("Connected to nucbuntu", store.StatusText);

            var seek = JsonValue.Object(("zones_seek_changed", JsonValue.Array(JsonValue.Object(
                ("zone_id", JsonValue.String(RoonZoneTests.KefZoneId)), ("seek_position", JsonValue.Number(41))))));
            core.Socket.Push(new MooMessage(MooVerb.Continue, "Changed", SubscribeId(core), seek.Encode()));
            Assert.True(await Wait.Until(() => store.Zones.FirstOrDefault(z => z.DisplayName == "KEF")?.ElapsedMs == 41_000));

            core.Socket.Close();
            Assert.True(await Wait.Until(() => store.Connection is RoonConnection.Reconnecting));
            Assert.Empty(store.Zones);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task SelectedZoneRequiresConnectionAndPresence() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        store.SelectedZoneId = RoonZoneTests.KefZoneId;
        Assert.Null(store.SelectedZone); // off
        store.Start(null);
        try
        {
            Assert.True(await Wait.Until(() => store.SelectedZone is not null));
            Assert.Equal("KEF", store.SelectedZone!.DisplayName);
            store.SelectedZoneId = "not-a-zone";
            Assert.Null(store.SelectedZone);
            store.SelectedZoneId = null;
            Assert.Null(store.SelectedZone);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task StopResetsToOff() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        store.Start(null);
        Assert.True(await Wait.Until(() => store.Zones.Count == 2));
        store.Stop();
        Assert.Equal(new RoonConnection.Off(), store.Connection);
        Assert.Null(store.Core);
        Assert.Empty(store.Zones);
        Assert.False(store.IsActive);
    });

    [Fact]
    public Task AwaitingApprovalStatus() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core, tokens: new Dictionary<string, string>());
        store.Start(null);
        try
        {
            Assert.True(await Wait.Until(() => store.Connection == new RoonConnection.AwaitingApproval("nucbuntu")));
            Assert.Contains("Settings → Extensions", store.StatusText);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task PlayPauseSendsControl() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        store.SelectedZoneId = RoonZoneTests.KefZoneId;
        store.Start(null);
        try
        {
            Assert.True(await Wait.Until(() => store.SelectedZone is not null));
            await store.PlayPauseAsync();
            await store.NextAsync();
            await store.PreviousAsync();
            var controls = core.Socket.SentRequests.Where(r => r.Name == "com.roonlabs.transport:2/control").ToList();
            Assert.Equal(new[] { "playpause", "next", "previous" }, controls.Select(c => c.JsonBody!.Value["control"].StringValue));
            Assert.Equal(RoonZoneTests.KefZoneId, controls[0].JsonBody!.Value["zone_or_output_id"].StringValue);
            Assert.Null(store.LastError);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task SeekAppliesLocallyAndSendsRequest() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        store.SelectedZoneId = RoonZoneTests.KefZoneId;
        store.Start(null);
        try
        {
            Assert.True(await Wait.Until(() => store.SelectedZone is not null));
            await store.SeekAsync(95_400);
            Assert.Equal(95_000, store.SelectedZone!.ElapsedMs);
            var seek = core.Socket.SentRequests.First(r => r.Name == "com.roonlabs.transport:2/seek").JsonBody!.Value;
            Assert.Equal(95, seek["seconds"].IntValue);
            Assert.Equal(RoonZoneTests.KefZoneId, seek["zone_or_output_id"].StringValue);
            Assert.Null(store.LastError);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task SeekWithoutSeekableZoneSetsLastError() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        await store.SeekAsync(1000);
        Assert.Equal("Roon seek failed: no seekable zone", store.LastError);
        Assert.Empty(core.Socket.SentRequests);
    });

    [Fact]
    public Task ControlFailureSetsLastError() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed")) { ControlStatus = "InvalidRequest" };
        var store = MakeStore(core);
        store.SelectedZoneId = RoonZoneTests.KefZoneId;
        store.Start(null);
        try
        {
            Assert.True(await Wait.Until(() => store.SelectedZone is not null));
            await store.NextAsync();
            Assert.Equal("Roon next failed: InvalidRequest", store.LastError);
        }
        finally { store.Stop(); }
    });

    [Fact]
    public Task ControlWithoutZoneSetsLastError() => OnMain(async () =>
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var store = MakeStore(core);
        await store.PlayPauseAsync();
        Assert.Equal("Roon playpause failed: no zone available", store.LastError);
        Assert.Empty(core.Socket.SentRequests);
    });
}
```

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on `RoonStore`, `RoonConnection`.

- [ ] **Step 3: Implement RoonStore.cs**

```csharp
using CommunityToolkit.Mvvm.ComponentModel;

namespace RoonKit;

public abstract record RoonConnection
{
    public sealed record Off : RoonConnection;
    public sealed record Searching : RoonConnection;
    public sealed record Connecting(string Host) : RoonConnection;
    public sealed record AwaitingApproval(string CoreName) : RoonConnection;
    public sealed record Connected(string CoreName) : RoonConnection;
    public sealed record Reconnecting(string Reason) : RoonConnection;
}

/// UI-facing Roon state: connection, the zone list, the zone the user picked, and the transport
/// commands for it. Same threading contract as SpeakerStore. Port of RoonStore.swift.
public sealed class RoonStore : ObservableObject
{
    private readonly RoonSession _session;
    private RoonZoneList _zoneList = new();
    private CancellationTokenSource? _cts;
    private RoonConnection _connection = new RoonConnection.Off();
    private RoonCore? _core;
    private IReadOnlyList<RoonZone> _zones = Array.Empty<RoonZone>();
    private string? _selectedZoneId;
    private string? _lastError;

    public RoonStore(RoonSession session) => _session = session;

    public RoonConnection Connection { get => _connection; private set { if (SetProperty(ref _connection, value)) OnPropertyChanged(nameof(SelectedZone)); } }
    public RoonCore? Core { get => _core; private set => SetProperty(ref _core, value); }
    public IReadOnlyList<RoonZone> Zones { get => _zones; private set { if (SetProperty(ref _zones, value)) OnPropertyChanged(nameof(SelectedZone)); } }
    /// The zone the user picked; persistence belongs to the caller.
    public string? SelectedZoneId { get => _selectedZoneId; set { if (SetProperty(ref _selectedZoneId, value)) OnPropertyChanged(nameof(SelectedZone)); } }
    public string? LastError { get => _lastError; private set => SetProperty(ref _lastError, value); }

    public bool IsActive => _cts is not null;

    /// The selected zone while the Core is connected and lists it; null is the widget's signal to fall back to the speaker.
    public RoonZone? SelectedZone =>
        Connection is RoonConnection.Connected && SelectedZoneId is string id && _zoneList.ById.TryGetValue(id, out var zone) ? zone : null;

    public string StatusText => Connection switch
    {
        RoonConnection.Off => "Off",
        RoonConnection.Searching => "Searching for a Roon Core…",
        RoonConnection.Connecting c => $"Connecting to {c.Host}…",
        RoonConnection.AwaitingApproval a => $"Approve KEF Now in Roon on {a.CoreName}: Settings → Extensions → Enable",
        RoonConnection.Connected c => $"Connected to {c.CoreName}",
        RoonConnection.Reconnecting r => $"Reconnecting: {r.Reason}",
        _ => "",
    };

    // MARK: Lifecycle

    public void Start(string? manualAddress)
    {
        if (_cts is not null) return;
        Connection = new RoonConnection.Searching();
        _cts = new CancellationTokenSource();
        _ = ConsumeAsync(manualAddress, _cts.Token);
    }

    public void Stop()
    {
        _cts?.Cancel();
        _cts = null;
        Connection = new RoonConnection.Off();
        Core = null;
        _zoneList = new RoonZoneList();
        Zones = Array.Empty<RoonZone>();
    }

    public void Restart(string? manualAddress) { Stop(); Start(manualAddress); }

    private async Task ConsumeAsync(string? manualAddress, CancellationToken ct)
    {
        try
        {
            await foreach (var e in _session.Events(manualAddress, ct))
            {
                if (ct.IsCancellationRequested) break;
                Handle(e);
            }
        }
        catch (OperationCanceledException) { }
    }

    private void Handle(RoonEvent e)
    {
        switch (e)
        {
            case RoonEvent.Searching: Connection = new RoonConnection.Searching(); break;
            case RoonEvent.Connecting c: Connection = new RoonConnection.Connecting(c.Host); break;
            case RoonEvent.AwaitingApproval a: Connection = new RoonConnection.AwaitingApproval(a.CoreName); break;
            case RoonEvent.Registered r: Core = r.Core; Connection = new RoonConnection.Connected(r.Core.Name); break;
            case RoonEvent.Zones z: _zoneList = z.List; Zones = _zoneList.Sorted; break;
            case RoonEvent.ZonesChanged c: _zoneList.Apply(c.Body); Zones = _zoneList.Sorted; break;
            case RoonEvent.Disconnected d: Connection = new RoonConnection.Reconnecting(d.Reason); _zoneList = new RoonZoneList(); Zones = Array.Empty<RoonZone>(); break;
        }
    }

    // MARK: Transport

    public Task PlayPauseAsync() => ControlAsync("playpause");
    public Task NextAsync() => ControlAsync("next");
    public Task PreviousAsync() => ControlAsync("previous");

    /// Jumps to `ms`; applied locally at once so the scrubber does not snap back before the Core's next seek update.
    public async Task SeekAsync(int ms)
    {
        if (SelectedZone is not { IsSeekAllowed: true } zone)
        {
            LastError = "Roon seek failed: no seekable zone";
            return;
        }
        var seconds = Math.Max(ms, 0) / 1000;
        if (zone.NowPlaying is not null)
        {
            _zoneList.ById[zone.Id] = zone with { NowPlaying = zone.NowPlaying with { SeekPositionSeconds = seconds } };
            Zones = _zoneList.Sorted;
        }
        try { await _session.SeekAsync(zone.Id, seconds); LastError = null; }
        catch (Exception e) { LastError = $"Roon seek failed: {Describe(e)}"; }
    }

    private async Task ControlAsync(string command)
    {
        if (SelectedZone is not RoonZone zone)
        {
            LastError = $"Roon {command} failed: no zone available";
            return;
        }
        try { await _session.ControlAsync(zone.Id, command); LastError = null; }
        catch (Exception e) { LastError = $"Roon {command} failed: {Describe(e)}"; }
    }

    private static string Describe(Exception e) => e switch
    {
        MooException { Kind: MooErrorKind.Rejected } m => m.Detail,
        MooException { Kind: MooErrorKind.NotConnected } => "not connected",
        MooException { Kind: MooErrorKind.Closed } m => m.Detail,
        _ => e.Message,
    };
}
```

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test tests/RoonKit.Tests -v q`, all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): RoonStore — connection status, zones, selection, transport and seek"
```

### Task 17: PlaybackResolver

**Files:**
- Create: `apps/windows/src/RoonKit/PlaybackResolver.cs`
- Test: `apps/windows/tests/RoonKit.Tests/PlaybackResolverTests.cs` (ports `PlaybackResolverTests.swift`)
- Ports: `PlaybackResolver.swift`

**Interfaces:**
- Produces: `enum PlaybackSource { Kef, Roon }`; `sealed record KefPlayback(NowPlaying NowPlaying, int ElapsedMs, string Headline, string SourceLine)`; `sealed record PlaybackSnapshot(PlaybackSource Source, NowPlaying NowPlaying, int ElapsedMs, string Headline, string SourceLine, TransportAvailability Transport, bool CanSeek = false)`; `static class PlaybackResolver { static PlaybackSource Source(NowPlaying kef, RoonZone? roon); static PlaybackSnapshot Snapshot(KefPlayback kef, RoonZone? roon, RoonCore? core); }`. Roon wins whenever its zone is available, except when the speaker is on a physical input, or when Roon is idle while the speaker reports playing. Roon snapshot: headline = title or `"Nothing playing"`, source line `"Roon · <zone name>"`, `CanSeek = zone.IsSeekAllowed && DurationMs > 0`.

- [ ] **Step 1: Write the failing tests** — port the nine tests of `PlaybackResolverTests.swift` one to one, using these two builders and the assertions listed in the Swift file (`NoZoneFallsBackToKef`, `PhysicalInputAlwaysKef`, `IdleRoonWhileSpeakerPlaysIsKef`, `ActiveRoonWins`, `BothIdlePrefersRoon`, `RoonSnapshotFields`, `SeekRequiresFlagAndDuration`, `RoonSnapshotWithoutTrack`, `KefSnapshotPassesThrough`):

```csharp
using KefKit;
using RoonKit;

namespace RoonKit.Tests;

public class PlaybackResolverTests
{
    private static readonly RoonCore Core = new("c", "nucbuntu", "2.71", new Uri("http://192.168.1.41:9330"));

    private static RoonZone Zone(RoonZoneState state, string? title = "Cat") => new("z", "KEF", state,
        IsPlayAllowed: state != RoonZoneState.Playing, IsPauseAllowed: state == RoonZoneState.Playing,
        IsNextAllowed: true, IsPreviousAllowed: false, IsSeekAllowed: true,
        NowPlaying: title is null ? null : new RoonNowPlaying(title, "C418", "Alpha", "k", 186, 39));

    private static KefPlayback Kef(PlaybackState state, bool physical = false, string? serviceId = "airplay") => new(
        new NowPlaying { State = state, Title = "Speaker title", ServiceName = "AirPlay", ServiceId = serviceId, PlayLogicPath = physical ? "kef:/playlogic" : null },
        5000, "Speaker title", "AirPlay · Ethernet");

    [Fact]
    public void RoonSnapshotFields()
    {
        var snapshot = PlaybackResolver.Snapshot(Kef(PlaybackState.Paused), Zone(RoonZoneState.Paused), Core);
        Assert.Equal(PlaybackSource.Roon, snapshot.Source);
        Assert.Equal("Cat", snapshot.Headline);
        Assert.Equal("C418", snapshot.NowPlaying.Artist);
        Assert.Equal(PlaybackState.Paused, snapshot.NowPlaying.State);
        Assert.Equal(186_000, snapshot.NowPlaying.DurationMs);
        Assert.Equal(39_000, snapshot.ElapsedMs);
        Assert.Equal("Roon · KEF", snapshot.SourceLine);
        Assert.Equal("http://192.168.1.41:9330/api/image/k?scale=fit&width=300&height=300", snapshot.NowPlaying.CoverUrl!.ToString());
        Assert.Equal(new TransportAvailability(false, true, true), snapshot.Transport);
        Assert.True(snapshot.CanSeek);
    }

    [Fact]
    public void NoZoneFallsBackToKef() =>
        Assert.Equal(PlaybackSource.Kef, PlaybackResolver.Source(Kef(PlaybackState.Playing).NowPlaying, null));

    [Fact]
    public void PhysicalInputAlwaysKef()
    {
        Assert.Equal(PlaybackSource.Kef, PlaybackResolver.Source(Kef(PlaybackState.Playing, physical: true).NowPlaying, Zone(RoonZoneState.Playing)));
        Assert.Equal(PlaybackSource.Kef, PlaybackResolver.Source(Kef(PlaybackState.Stopped, physical: true).NowPlaying, Zone(RoonZoneState.Paused)));
    }

    [Fact]
    public void IdleRoonWhileSpeakerPlaysIsKef()
    {
        Assert.Equal(PlaybackSource.Kef, PlaybackResolver.Source(Kef(PlaybackState.Playing).NowPlaying, Zone(RoonZoneState.Paused)));
        Assert.Equal(PlaybackSource.Kef, PlaybackResolver.Source(Kef(PlaybackState.Playing).NowPlaying, Zone(RoonZoneState.Stopped)));
        Assert.Equal(PlaybackSource.Kef, PlaybackResolver.Source(Kef(PlaybackState.Playing).NowPlaying, Zone(RoonZoneState.Unknown("x"))));
    }

    [Fact]
    public void ActiveRoonWins()
    {
        Assert.Equal(PlaybackSource.Roon, PlaybackResolver.Source(Kef(PlaybackState.Playing).NowPlaying, Zone(RoonZoneState.Playing)));
        Assert.Equal(PlaybackSource.Roon, PlaybackResolver.Source(Kef(PlaybackState.Stopped).NowPlaying, Zone(RoonZoneState.Loading)));
    }

    [Fact]
    public void BothIdlePrefersRoon()
    {
        Assert.Equal(PlaybackSource.Roon, PlaybackResolver.Source(Kef(PlaybackState.Paused).NowPlaying, Zone(RoonZoneState.Paused)));
        Assert.Equal(PlaybackSource.Roon, PlaybackResolver.Source(Kef(PlaybackState.Stopped).NowPlaying, Zone(RoonZoneState.Stopped)));
    }

    [Fact]
    public void SeekRequiresFlagAndDuration()
    {
        var noSeek = Zone(RoonZoneState.Playing) with { IsSeekAllowed = false };
        Assert.False(PlaybackResolver.Snapshot(Kef(PlaybackState.Stopped), noSeek, Core).CanSeek);
        Assert.False(PlaybackResolver.Snapshot(Kef(PlaybackState.Stopped), Zone(RoonZoneState.Stopped, title: null), Core).CanSeek);
        Assert.False(PlaybackResolver.Snapshot(Kef(PlaybackState.Playing), null, Core).CanSeek);
    }

    [Fact]
    public void RoonSnapshotWithoutTrack()
    {
        var snapshot = PlaybackResolver.Snapshot(Kef(PlaybackState.Stopped), Zone(RoonZoneState.Stopped, title: null), Core);
        Assert.Equal("Nothing playing", snapshot.Headline);
        Assert.Equal(0, snapshot.NowPlaying.DurationMs);
        Assert.Null(snapshot.NowPlaying.CoverUrl);
    }

    [Fact]
    public void KefSnapshotPassesThrough()
    {
        var input = Kef(PlaybackState.Playing);
        var snapshot = PlaybackResolver.Snapshot(input, null, Core);
        Assert.Equal(PlaybackSource.Kef, snapshot.Source);
        Assert.Equal(input.NowPlaying, snapshot.NowPlaying);
        Assert.Equal(5000, snapshot.ElapsedMs);
        Assert.Equal("Speaker title", snapshot.Headline);
        Assert.Equal("AirPlay · Ethernet", snapshot.SourceLine);
        Assert.Equal(input.NowPlaying.Transport, snapshot.Transport);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail** — build FAILS on `PlaybackResolver`.

- [ ] **Step 3: Implement**

```csharp
using KefKit;

namespace RoonKit;

public enum PlaybackSource { Kef, Roon }

/// What the speaker itself reports, as SpeakerStore presents it.
public sealed record KefPlayback(NowPlaying NowPlaying, int ElapsedMs, string Headline, string SourceLine);

/// Everything the now-playing block and the transport row need, from whichever source won.
public sealed record PlaybackSnapshot(PlaybackSource Source, NowPlaying NowPlaying, int ElapsedMs, string Headline, string SourceLine,
                                      TransportAvailability Transport, bool CanSeek = false);

/// Picks the metadata source. Roon wins whenever its zone is available, except when the speaker is
/// on a physical input, or when Roon is idle while the speaker reports playing (another sender).
public static class PlaybackResolver
{
    public static PlaybackSource Source(NowPlaying kef, RoonZone? roon)
    {
        if (roon is null) return PlaybackSource.Kef;
        if (kef.IsPhysicalInput) return PlaybackSource.Kef;
        if (!roon.IsActive && kef.State == PlaybackState.Playing) return PlaybackSource.Kef;
        return PlaybackSource.Roon;
    }

    public static PlaybackSnapshot Snapshot(KefPlayback kef, RoonZone? roon, RoonCore? core)
    {
        if (Source(kef.NowPlaying, roon) == PlaybackSource.Kef || roon is null)
            return new PlaybackSnapshot(PlaybackSource.Kef, kef.NowPlaying, kef.ElapsedMs, kef.Headline, kef.SourceLine, kef.NowPlaying.Transport);
        var nowPlaying = roon.ToNowPlaying(core);
        return new PlaybackSnapshot(PlaybackSource.Roon, nowPlaying, roon.ElapsedMs, nowPlaying.Title ?? "Nothing playing",
            $"Roon · {roon.DisplayName}", nowPlaying.Transport, roon.IsSeekAllowed && nowPlaying.DurationMs > 0);
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass** — `dotnet test -v q` (whole solution), all PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/windows
git commit -m "feat(windows): PlaybackResolver picks the Roon zone or the speaker for the widget"
```

### Task 18: SoodLocator over UDP, the opt-in live Roon test, and the Windows README

**Files:**
- Modify: `apps/windows/src/RoonKit/Sood.cs` (add `SoodLocator`)
- Test: `apps/windows/tests/RoonKit.Tests/LiveRoonTests.cs`
- Create: `apps/windows/README.md`
- Modify: `README.md` (repo root), `apps/macos/README.md`

**Interfaces:**
- Produces: `sealed class SoodLocator : IRoonCoreLocator` — one `UdpClient` bound to any port with broadcast enabled and multicast TTL 1; sends `Sood.Query()` to `239.255.90.90:9003` and `255.255.255.255:9003`; reads replies until the timeout; keeps those `RoonCoreEndpoint.FromMessage` accepts; dedupes by core id (or `host:port`).

- [ ] **Step 1: Write the opt-in live test**

```csharp
using RoonKit;

namespace RoonKit.Tests;

/// Talks to a real Roon Core on the LAN. Runs only with ROON_LIVE=1; the first run leaves a pending
/// "KEF Now (<hostname>)" entry in Roon → Settings → Extensions.
public class LiveRoonTests
{
    private static bool Live => Environment.GetEnvironmentVariable("ROON_LIVE") == "1";

    [Fact]
    public async Task DiscoverConnectAndRegister()
    {
        if (!Live) return; // Assert.Skip is not available on this xUnit line; an early return keeps the test green and inert.
        var found = await new SoodLocator().LocateAsync(TimeSpan.FromSeconds(2));
        Assert.NotEmpty(found);
        var session = new RoonSession(RoonExtensionInfo.KefNow("live-test", "test", Environment.MachineName), new InMemoryRoonTokenStore(),
            new SoodLocator(), url => new WebSocketMooSocket(url), approvalGrace: TimeSpan.FromMilliseconds(500));
        var events = new EventCollector();
        using var cts = new CancellationTokenSource();
        _ = Task.Run(async () => { await foreach (var e in session.Events(null, cts.Token)) events.Add(e); });
        Assert.True(await Wait.Until(() => events.Any<RoonEvent.AwaitingApproval>() || events.Any<RoonEvent.Registered>(), 8000), string.Join(", ", events.All));
        cts.Cancel();
    }
}
```

- [ ] **Step 2: Implement SoodLocator** (append to `Sood.cs`)

```csharp
using System.Net;
using System.Net.Sockets;

/// SOOD over one UDP socket: send the query to the multicast group and the broadcast address,
/// then read unicast replies until the timeout.
public sealed class SoodLocator : IRoonCoreLocator
{
    public async Task<IReadOnlyList<RoonCoreEndpoint>> LocateAsync(TimeSpan timeout, CancellationToken ct = default)
    {
        using var udp = new UdpClient(AddressFamily.InterNetwork);
        udp.EnableBroadcast = true;
        udp.Client.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastTimeToLive, 1);
        udp.Client.Bind(new IPEndPoint(IPAddress.Any, 0));

        var query = Sood.Query();
        foreach (var address in new[] { Sood.MulticastGroup, Sood.BroadcastAddress })
        {
            try { await udp.SendAsync(query, new IPEndPoint(IPAddress.Parse(address), Sood.Port), ct); }
            catch (SocketException e) { Log.Info($"SOOD send to {address} failed: {e.Message}"); }
        }

        var found = new List<RoonCoreEndpoint>();
        var seen = new HashSet<string>();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(timeout);
        try
        {
            while (true)
            {
                var result = await udp.ReceiveAsync(deadline.Token);
                if (Sood.Parse(result.Buffer) is not SoodMessage message) continue;
                if (RoonCoreEndpoint.FromMessage(message, result.RemoteEndPoint.Address.ToString()) is not RoonCoreEndpoint endpoint) continue;
                if (seen.Add(endpoint.CoreId ?? $"{endpoint.Host}:{endpoint.HttpPort}")) found.Add(endpoint);
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { /* timeout: done */ }
        return found;
    }
}
```

`Log` is `KefKit.Log` (Task 7); add `using KefKit;` at the top of `Sood.cs`.

- [ ] **Step 3: Run the suite, then the live test against the LAN**

Run: `dotnet test -v q` — all PASS (the live test returns early).
Run: `ROON_LIVE=1 dotnet test tests/RoonKit.Tests --filter LiveRoonTests -v n` on the Mac with the Core up.
Expected: PASS, and a new pending entry "KEF Now (<this Mac's name>)" under Roon → Settings → Extensions. Remove it there afterwards (it is the test identity, `os = "test"`). This is the first live observation of the per-machine identity; record it in `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` under "Spike results" as a one-line note.

- [ ] **Step 4: Write the READMEs**

`apps/windows/README.md`:
````markdown
# KEF Now (Windows)

Windows port of the macOS menu bar app. Design:
`../../docs/superpowers/specs/2026-09-17-kef-now-windows-design.md`.

## Status

The two core libraries are ported and tested; the WinUI 3 shell, the volume
hotkeys and packaging follow in later plans.

## Build and test (macOS or Windows)

```bash
cd apps/windows
dotnet test            # KefKit.Tests + RoonKit.Tests
ROON_LIVE=1 dotnet test tests/RoonKit.Tests --filter LiveRoonTests   # against a Roon Core on the LAN
```

Requires the .NET 10 SDK (`global.json` pins `10.0.x`). The libraries target
`net10.0` and contain no Windows API, so this runs on the Mac.

## Layout

- `src/KefKit` — speaker HTTP API, event loop, `SpeakerStore`, discovery
  (mirrors `apps/macos/Sources/KefKit` file for file)
- `src/RoonKit` — SOOD discovery, MOO over WebSocket, `RoonSession`,
  `RoonStore`, `PlaybackResolver` (mirrors `apps/macos/Sources/RoonKit`)
- `tests/*` — xUnit ports of the Swift tests; the JSON fixtures are linked
  from the macOS test folders, not copied

## Rules shared with the macOS app

- Speaker quirks are fixed in both ports. Capture the behaviour as a fixture
  first so both test suites fail the same way.
- Roon identity is per machine: `tech.voska.kefnow.<os>.<hostname>`,
  display name `KEF Now (<hostname>)`. Renaming the machine creates a new
  extension entry in Roon that needs Enable once more.
````

Root `README.md`: after the `apps/macos/` bullet add
```markdown
- **[apps/windows/](apps/windows/README.md)** — KEF Now for Windows: the
  core libraries ported to .NET 10 (tested on the Mac); the WinUI shell
  follows. Design: `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md`.
- **[docs/ideas/fine-volume-step.md](docs/ideas/fine-volume-step.md)** —
  idea: a modifier that forces the hotkey volume step to 1 (⌥⇧ on macOS,
  Ctrl on Windows).
```

`apps/macos/README.md`: add under "Layout" a line: "A Windows port lives in `../windows/`; `KefKit` and `RoonKit` are mirrored there file for file and share these test fixtures, so a speaker or Roon fix belongs in both."

- [ ] **Step 5: Commit**

```bash
git add apps/windows README.md apps/macos/README.md
git commit -m "feat(windows): SOOD locator over UDP, opt-in live Roon test, README for the Windows port"
```

---

## Part C — Spikes on a Windows 11 machine

These four tasks are observations, not code to keep. Each one builds a throwaway program in a
scratch folder outside the repo (for example `%USERPROFILE%\kefnow-spikes\<name>`), records what
was seen, and ends with a commit to the design spec's "Spike results" section. Write every result
as **observed** with the Windows build number (`winver`), the App SDK version and the date, per the
repo convention; a result that was not seen is written as "not tested", never inferred. The
decision rules are in spec §12.

### Task 19: Development environment (spec Spike 4)

**Files:**
- Modify: `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` ("Spike results")

- [ ] **Step 1: Pick the machine.** Either a Windows 11 PC on the same LAN as the speaker and the Core, or a Windows 11 Arm VM on the Mac with **bridged** networking (Parallels: "Bridged Network"; UTM: bridged mode). Record which.

- [ ] **Step 2: Toolchain.** Install the .NET 10 SDK and the current Windows App SDK, then check:
```powershell
dotnet --version                       # 10.x
winget list Microsoft.WindowsAppRuntime  # note the version
```
Record whether a project with `<TargetFramework>net10.0-windows10.0.22000.0</TargetFramework>` and the current `Microsoft.WindowsAppSDK` package restores. This settles the "which App SDK line supports net10.0" item in spec §3.

- [ ] **Step 3: Network reach from the machine.**
```powershell
curl.exe -s "http://<speaker-ip>/api/getData?path=player:volume&roles=value"   # the [{"type":"i32_",...}] envelope
curl.exe -s -m 12 "http://<speaker-ip>/api/event/pollQueue?queueId=%7Bbogus%7D&timeout=10"  # any HTTP answer within ~12 s proves the long poll survives
```
Record both. Then run the library tests on this machine: `dotnet test` in `apps/windows` must pass here too.

- [ ] **Step 4: Record and commit.** Append to "Spike results": machine type, Windows build, SDK and App SDK versions, both curl results, the test run result.
```bash
git add docs/superpowers/specs/2026-09-17-kef-now-windows-design.md
git commit -m "docs: spike 4 results — Windows development environment"
```

### Task 20: Tray icon and flyout shell in WinUI 3, unpackaged (spec Spike 1)

**Files:**
- Modify: `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` ("Spike results")

- [ ] **Step 1: Scaffold** a blank unpackaged WinUI 3 app (`dotnet new winui3`, or the Visual Studio "Blank App, Packaged (WinUI 3 in Desktop)" template with `<WindowsPackageType>None</WindowsPackageType>` and `<WindowsAppSDKSelfContained>true</WindowsAppSDKSelfContained>`), targeting `net10.0-windows10.0.22000.0`. Add `Microsoft.Windows.CsWin32` and a `NativeMethods.txt` listing `Shell_NotifyIcon`, `Shell_NotifyIconGetRect`, `SetWindowLongPtr`, `GetWindowLongPtr`, `SetWindowPos`, `LoadIconMetric`, `WM_LBUTTONUP`, `WM_RBUTTONUP`, `WM_APP`.

- [ ] **Step 2: Tray icon.** In `App.OnLaunched`, create no window. Create a hidden message-only `HWND` (CsWin32 `CreateWindowEx` with `HWND_MESSAGE`) and call `Shell_NotifyIcon(NIM_ADD)` with `uCallbackMessage = WM_APP + 1`. Confirm the icon appears. Then replace the icon with a 16×16 bitmap drawn at runtime (`System.Drawing.Bitmap` → `GetHicon`) via `NIM_MODIFY | NIF_ICON`. Record: appears / swaps.

- [ ] **Step 3: Flyout window.** On left click, create a `Window`, `AppWindow.Presenter = OverlappedPresenter.Create()` with `SetBorderAndTitleBar(false, false)`, `IsAlwaysOnTop = true`, `IsResizable = false`; `SystemBackdrop = new DesktopAcrylicBackdrop()`; add `WS_EX_TOOLWINDOW` via `SetWindowLongPtr(GWL_EXSTYLE)`. Position from `Shell_NotifyIconGetRect` and the monitor work area (`DisplayArea.GetFromRect`). Close on `Activated` with `WindowActivationState.Deactivated`. Content: a `StackPanel` with a `TextBlock` and a button that toggles a second paragraph, so the height changes; resize the window from the root element's `SizeChanged` via `AppWindow.Resize`. Record: shows next to the icon (yes/no, and where when the taskbar is on the left/top), closes on outside click, height follows content (or the symptom if not), acrylic visible, corners rounded or square.

- [ ] **Step 4: Right click.** Show a `MenuFlyout` with Open / Quit at the cursor (`ShowAt` on a hidden `Window`, or a Win32 `TrackPopupMenu`). Record which worked.

- [ ] **Step 5: Overflow.** Hide the icon into the taskbar overflow (chevron) and repeat step 3. Record what `Shell_NotifyIconGetRect` returns and where the flyout lands.

- [ ] **Step 6: Record and commit.** Write the verdict against the gate in spec §3: WinUI 3 stays, or fall back to WPF (say which step failed).
```bash
git commit -am "docs: spike 1 results — WinUI 3 tray icon and flyout shell"
```

### Task 21: Keyboard hook, hotkey chord, OSD placement (spec Spike 2)

**Files:**
- Modify: `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` ("Spike results")

- [ ] **Step 1: Hook.** A console or WinForms program that installs `SetWindowsHookEx(WH_KEYBOARD_LL)` on a thread with a message loop; the callback returns `1` for `VK_VOLUME_UP`, `VK_VOLUME_DOWN`, `VK_VOLUME_MUTE` on `WM_KEYDOWN`/`WM_SYSKEYDOWN` and `WM_KEYUP`, logs `Environment.TickCount64` and the vk, and calls `CallNextHookEx` for everything else. Press the keys with Notepad in front. Record: system volume unchanged (yes/no), Windows OSD shown (yes/no), key events logged, callback duration from the log.

- [ ] **Step 2: Elevated window in front.** Open Task Manager (elevated) and press the keys while it has focus. Record whether the hook still saw the keys and whether the system volume moved. This is the parity-gap question in spec §8.2 item 4.

- [ ] **Step 3: Pass-through.** Change the callback to return `CallNextHookEx` for the volume keys and confirm the Windows OSD and system volume come back. Record.

- [ ] **Step 4: Repeat and mute.** Hold volume up: log the `WM_KEYDOWN` cadence (ms between events). Hold mute: confirm repeats arrive as `WM_KEYDOWN` without an up in between (the per-key is-down rule depends on this). Record both.

- [ ] **Step 5: `RegisterHotKey` experiment.** In a second run, `RegisterHotKey(hwnd, 1, 0, VK_VOLUME_UP)` with no hook. Press the key. Record whether `WM_HOTKEY` arrives *and* whether the system volume still moves. If the volume does not move, `RegisterHotKey` swallows the key and the hook may be unnecessary (spec §8.2, rejected alternative).

- [ ] **Step 6: Chord clash.** `RegisterHotKey(hwnd, 2, MOD_CONTROL | MOD_ALT, VK_UP)` and `VK_DOWN`. Record the return value and `GetLastError` (`ERROR_HOTKEY_ALREADY_REGISTERED` = 1409 means a clash, typically Intel graphics hotkeys), and whether `WM_HOTKEY` auto-repeats while held.

- [ ] **Step 7: OSD position.** With the hook off, press a volume key and note where Windows draws its own volume popup on this build (screenshot; note monitor count and which monitor). Record.

- [ ] **Step 8: Record and commit.**
```bash
git commit -am "docs: spike 2 results — low-level keyboard hook, RegisterHotKey, OSD placement"
```

### Task 22: Discovery, firewall, duplicate Roon identity (spec Spike 3)

**Files:**
- Modify: `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` ("Spike results")

- [ ] **Step 1: DNS-SD.** A console program (CsWin32: `DnsServiceBrowse`, `DnsServiceResolve`, `DnsServiceBrowseCancel`) browsing `_airplay._tcp.local` for 5 s, resolving each instance, and printing instance name, host, IPv4 addresses and the TXT records. Record whether the LSX II LT appears with `manufacturer=KEF` and an IPv4 address, and how long the first result took.

- [ ] **Step 2: SOOD through the firewall.** Run the ported `SoodLocator` from this repo (a small console project referencing `src/RoonKit`) with Windows Defender Firewall on default settings: first on a **Private** network profile, then switch the profile to **Public** (Settings → Network → properties). Record for each: replies received (yes/no), whether Windows showed a firewall prompt, and the Core name and address if found. This decides whether `install.ps1` adds an inbound UDP rule (spec §7).

- [ ] **Step 3: Duplicate extension id.** Run the repo's live test from this machine with the identity deliberately set to the Mac app's id: temporarily call `new RoonExtensionInfo("tech.voska.kefnow", "KEF Now", "spike", "Filip Voska", "noreply@local")` in a copy of `LiveRoonTests` while the Mac app is connected and enabled on the same Core. Record what Roon → Settings → Extensions shows (one entry, two entries, a replaced entry), and whether the second `register` got `Registered` or stayed pending. Then repeat with the proper per-machine id and confirm a separate entry appears. Remove the spike entries in Roon afterwards.

- [ ] **Step 4: Record and commit.**
```bash
git commit -am "docs: spike 3 results — DNS-SD discovery, SOOD through the firewall, duplicate Roon identity"
```

After Tasks 19–22: re-read spec §12's decision rules against the recorded results, update §3 (WinUI 3 or WPF), §7 (locator, firewall rule) and §8.2 (hook or `RegisterHotKey`; elevated-window gap) as needed, commit as `docs: apply spike results to the Windows design`, and then write Plan 2 (shell) with `superpowers:writing-plans`.

---

## Appendix A — the remaining RoonSessionTests (Task 15, Step 1)

These ten tests complete `RoonSessionTests.cs`. They use the helpers defined in Task 15 (`MakeSession`, `Collect`, `KnownToken`, `Endpoint`, `Extension`, `RecordingSleep`) and `ScriptedCore`.

```csharp
    [Fact]
    public async Task ChangedEmitsZonesChanged()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = MakeSession(core, KnownToken());
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            var subscribeId = core.Socket.SentRequests.First(r => r.Name.EndsWith("subscribe_zones")).RequestId;
            var body = JsonValue.Object(("zones_seek_changed", JsonValue.Array(JsonValue.Object(("zone_id", JsonValue.String("z")), ("seek_position", JsonValue.Number(3))))));
            core.Socket.Push(new MooMessage(MooVerb.Continue, "Changed", subscribeId, body.Encode()));
            Assert.True(await Wait.Until(() => events.All.Contains(new RoonEvent.ZonesChanged(body))));
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task ControlSendsBodyAndSucceeds()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = MakeSession(core, KnownToken());
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            await session.ControlAsync("z1", "playpause");
            var control = core.Socket.SentRequests.First(r => r.Name == "com.roonlabs.transport:2/control");
            Assert.Equal(JsonValue.Object(("zone_or_output_id", JsonValue.String("z1")), ("control", JsonValue.String("playpause"))), control.JsonBody);
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task SeekSendsAbsoluteSeconds()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = MakeSession(core, KnownToken());
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            await session.SeekAsync("z1", 95);
            var seek = core.Socket.SentRequests.First(r => r.Name == "com.roonlabs.transport:2/seek");
            Assert.Equal(JsonValue.Object(("zone_or_output_id", JsonValue.String("z1")), ("how", JsonValue.String("absolute")), ("seconds", JsonValue.Number(95))), seek.JsonBody);
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task ControlRejectedThrows()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed")) { ControlStatus = "InvalidRequest" };
        var session = MakeSession(core, KnownToken());
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            var ex = await Assert.ThrowsAsync<MooException>(() => session.ControlAsync("z1", "next"));
            Assert.Equal(MooErrorKind.Rejected, ex.Kind);
            Assert.Equal("InvalidRequest", ex.Detail);
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task ControlWithoutConnectionThrows()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = MakeSession(core, new InMemoryRoonTokenStore());
        var ex = await Assert.ThrowsAsync<MooException>(() => session.ControlAsync("z1", "next"));
        Assert.Equal(MooErrorKind.NotConnected, ex.Kind);
    }

    [Fact]
    public async Task CloseEmitsDisconnectedAndReconnects()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var sleeps = new List<TimeSpan>();
        var locator = new FixedLocator(Endpoint);
        var session = MakeSession(core, KnownToken(), locator, sleeps);
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            core.Socket.Close();
            Assert.True(await Wait.Until(() => core.Socket.ConnectCount >= 2));
            Assert.True(events.Any<RoonEvent.Disconnected>());
            lock (sleeps) Assert.Equal(TimeSpan.FromSeconds(1), sleeps[0]);
            Assert.True(locator.Calls >= 2);
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task NoCoreFoundEmitsSearchingAndRetries()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var sleeps = new List<TimeSpan>();
        var session = MakeSession(core, new InMemoryRoonTokenStore(), new FixedLocator(), sleeps);
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.All.OfType<RoonEvent.Searching>().Count() >= 3));
            lock (sleeps) Assert.Equal(TimeSpan.FromSeconds(10), sleeps[0]);
            Assert.Equal(0, core.Socket.ConnectCount);
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task ManualAddressSkipsLocator()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var locator = new FixedLocator();
        var session = MakeSession(core, KnownToken(), locator);
        var (events, cts) = Collect(session, "10.0.0.9:9331");
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Registered>()));
            Assert.Equal(0, locator.Calls);
            Assert.Equal(new RoonEvent.Connecting("10.0.0.9"), events.All[0]);
            var registered = Assert.IsType<RoonEvent.Registered>(events.All[1]);
            Assert.Equal("http://10.0.0.9:9331", registered.Core.HttpBase.ToString().TrimEnd('/'));
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task PendingApprovalOutlivesWatchdog()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = new RoonSession(Extension, new InMemoryRoonTokenStore(), new FixedLocator(Endpoint), _ => core.Socket,
            approvalGrace: TimeSpan.FromMilliseconds(1), watchdog: TimeSpan.FromMilliseconds(30), sleep: RecordingSleep(new List<TimeSpan>()));
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.All.Contains(new RoonEvent.AwaitingApproval("nucbuntu"))));
            await Task.Delay(150);
            Assert.Equal(1, core.Socket.ConnectCount); // the pending registration must not be torn down by the watchdog
            Assert.False(events.Any<RoonEvent.Disconnected>());
            core.Approve();
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
        }
        finally { cts.Cancel(); }
    }

    [Fact]
    public async Task UnregisterClosesConnection()
    {
        var core = new ScriptedCore(Fixtures.Load("zones-subscribed"));
        var session = MakeSession(core, KnownToken());
        var (events, cts) = Collect(session);
        try
        {
            Assert.True(await Wait.Until(() => events.Any<RoonEvent.Zones>()));
            var registerId = core.Socket.SentRequests.First(r => r.Name.EndsWith("/register")).RequestId;
            core.Socket.Push(new MooMessage(MooVerb.Continue, "Unregistered", registerId));
            Assert.True(await Wait.Until(() => events.All.Contains(new RoonEvent.Disconnected("unregistered by the core"))));
        }
        finally { cts.Cancel(); }
    }
```

## Execution notes

- Run `dotnet test` from `apps/windows/` after every task; both test projects must stay green together, not only the one touched.
- The store tests (Tasks 7, 8, 9, 16) run their bodies on `SingleThreadContext`. A test that "works when run alone but not in the suite" is almost always a body that escaped the context (a missing `OnMain`) or a `Task.Run` inside the store.
- `Assert.Equal` on `JsonValue` uses the structural equality from Task 2, so key order in expected values does not matter; on `MooMessage` it compares body bytes, so build expected replies with the same factory the code uses.
- Nothing here needs Windows until Task 19. If a Windows machine is not available yet, Tasks 1–18 are a complete, shippable increment on their own: two tested libraries and a README.
