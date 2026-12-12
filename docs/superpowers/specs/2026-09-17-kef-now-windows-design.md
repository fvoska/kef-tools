# KEF Now for Windows: native tray app with feature parity

Date: 2026-09-17. Status: plan for review. Nothing below has been built or
run on Windows. Every Windows claim carries one of three tags:

- **documented** — read on learn.microsoft.com on 2026-09-17 (URL given).
- **to verify** — expected from experience or community precedent, not yet
  exercised on a Windows machine against this speaker.
- **decision** — an open choice for the owner; a recommendation is given.

The macOS app is the reference: `apps/macos/README.md`,
`docs/superpowers/specs/2026-09-11-kef-now-menubar-design.md`, and
`docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`. Anything
about the speaker or Roon below is already observed there and is not
re-tagged.

## 1. Goal

A Windows tray app, KEF Now, with the same features as the macOS menu bar
app: what the speaker plays, transport, volume and mute, input switching,
power, first-run discovery, Roon zone metadata with seeking, volume
hotkeys with an on-screen readout, start at login, reset. The flyout keeps
the macOS layout (header, now playing, transport, volume, inputs, error
line; Settings replaces the player in place) and is built from Windows UI
elements, so it looks like a Windows 11 flyout, not a Mac popover.

The speaker protocol, the Roon protocol, the transport rules, the
`PlaybackResolver`, echo suppression, write coalescing, the input cooldown
and the reconnect backoff are ported one to one. They are not redesigned.

Not in scope: OS volume slider sync (the virtual audio device in
`docs/ideas/os-volume-sync.md`), a Windows widget, more than one speaker,
Windows 10 (see §4), MSIX/Store distribution.

## 2. Parity matrix

Every feature of the macOS app, the mechanism it uses there, the Windows
mechanism, and its status. "Same" means the ported core code covers it.

| # | Feature | macOS mechanism | Windows mechanism | Status |
|---|---|---|---|---|
| 1 | Tray icon; cover art thumbnail while playing (toggle in Settings) | `NSStatusItem`, `NSImage` thumbnail | `Shell_NotifyIcon` with `NIM_MODIFY` + `NIF_ICON`; 16×16 and 32×32 icons via `LoadIconMetric` | **documented** [1] |
| 2 | Click icon → transient flyout, same layout | `NSPopover` from the status button | Borderless always-on-top WinUI window placed next to the icon (`Shell_NotifyIconGetRect`), closed on deactivation | **documented** [1][2]; sizing **to verify** (§6.2) |
| 3 | Right-click | Opens the same popover | Left click opens the flyout; right click shows a small context menu (Open, Settings, Quit) | **decision** (§6.1) |
| 4 | Header: connection dot with LED-colour ring, device name, gear, power badge, tooltips | SwiftUI shapes, `.help()` | XAML `Ellipse`s, `ToolTipService`, `FontIcon` glyphs | Same |
| 5 | Now playing: 72 pt cover, title/artist/album, source line, progress, elapsed/remaining toggle | `AsyncImage`, `ScrubberView` | `Image` with HTTP `BitmapImage`, custom scrubber control | Same |
| 6 | Seeking through Roon | Drag on the scrubber | Pointer drag on the scrubber control | Same |
| 7 | Transport row with availability rule and hint line | `TransportAvailability` | Ported | Same |
| 8 | Standby view; loading placeholder | SwiftUI states | XAML visual states | Same |
| 9 | Volume row: mute, slider 0…max, limit marks, numeric, AirPlay mute hint | `Slider`, `VolumeRangeMarks` | `Slider` (no tick marks), custom marks overlay | Same |
| 10 | Input buttons with LED tint and 2 s cooldown | `SourcesView` | `ItemsRepeater` of toggle-styled buttons | Same |
| 11 | Error line (speaker or Roon) | Text | `TextBlock` | Same |
| 12 | First-run setup: discovery list + manual IP | Bonjour via `NWBrowser` (`_airplay._tcp`, TXT `manufacturer=KEF`), HTTP confirm | Win32 `DnsServiceBrowse` → `DnsServiceResolve` (TXT + IP), then the same HTTP confirm | **documented** API [3]; finding this speaker **to verify** (§7) |
| 13 | Settings sections that collapse, with summaries | Custom `SettingsSection` | WinUI `Expander` with header summary | Same |
| 14 | Speaker address + Test | `KefClient.getData(deviceName)` | Same | Same |
| 15 | Start at login | `SMAppService`, may need approval in System Settings | `HKCU\…\CurrentVersion\Run` value pointing at the exe | **documented** [4]; "disabled in Task Manager" readback **to verify** (§9) |
| 16 | Volume limits, step | `VolumeLimits`, `VolumeStep` | Ported | Same |
| 17 | Volume chord ⌃⌥↑/↓, no permission, no auto-repeat | Carbon `RegisterEventHotKey` + `KeyRepeater` | `RegisterHotKey` Ctrl+Alt+Up/Down; `WM_HOTKEY` auto-repeats by itself | **documented** [5]; clash with Intel graphics hotkeys **to verify** (§8.1) |
| 18 | Volume keys swallowed so the OS level stays put; Accessibility permission watched | `CGEventTap` + `AXIsProcessTrusted` watchdog | `WH_KEYBOARD_LL` hook returning nonzero for `VK_VOLUME_UP/DOWN/MUTE`; no permission | **documented** [6]; **different approach** for the failure modes (§8.2) |
| 19 | Keys fall through when no speaker / offline / standby / AirPlay holds mute | `onPress` returns false → event passed on | Hook calls `CallNextHookEx` when a cached flag says the speaker does not accept writes | Same rule, **different plumbing** (§8.2) |
| 20 | Volume HUD, non-activating, 1.2 s, follows the system panel's position | `NSPanel` `.nonactivatingPanel` | Window with `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`, `HWND_TOPMOST`, `SWP_NOACTIVATE`, acrylic | **documented** styles [7]; position **to verify** (§8.3) |
| 21 | Roon: SOOD discovery, MOO over WebSocket, pairing token, zones, transport, seek, cover art | `RoonKit` | Port: UDP socket, `ClientWebSocket` binary frames | **documented** WebSocket [8]; SOOD replies through Windows Firewall **to verify** (§7) |
| 22 | Persistence, Reset with inline confirmation | `UserDefaults` | `settings.json` in `%LOCALAPPDATA%\KEF Now\` | Same |
| 23 | One running copy | Shared bundle id, manual rule | `AppInstance.FindOrRegisterForKey` + redirect, before any window | **documented** [9] |
| 24 | Local build + install script; no notarization | `bundle.sh`, `local-setup.sh`, ad-hoc sign | `dotnet publish` self-contained unpackaged; `install.ps1` copies to `%LOCALAPPDATA%\Programs\KEF Now`; no signing | **documented** deployment [10] |
| 25 | Light/dark appearance | Automatic | WinUI follows the system theme; the tray icon glyph needs light and dark variants chosen by hand | **to verify** (§6.4) |

Nothing on the list is impossible on Windows. Two things change shape:
the volume keys (rows 18–19, §8.2) and the HUD/OSD interplay (§8.3). One
convenience is lost: macOS asks for one Accessibility permission and the
app can read whether it has it; Windows asks for nothing, but also tells
the app nothing when it takes the hook away (§8.2).

## 3. Technology choice

Three ways to build a native Windows UI were weighed.

**WinUI 3 (Windows App SDK) with C# on .NET 10 — recommended.** .NET 10
is the current long-term support release (November 2025, supported to
November 2028); .NET 8's support ends in November 2026. The
current native Windows 11 stack: Fluent controls, `Expander`, `Slider`,
`NumberBox`, `ToggleSwitch`, Segoe Fluent Icons, Mica and Acrylic
backdrops (`Window.SystemBackdrop`, **documented** [11]), light/dark from
the system. Unpackaged self-contained deployment is **documented** [10],
so no certificate and no installer. Costs: no tray icon API of its own
(`Shell_NotifyIcon` by P/Invoke, ~150 lines; **documented** [1]); a
flyout is a second `Window` shaped by `OverlappedPresenter`
(`SetBorderAndTitleBar(false,false)`, `IsAlwaysOnTop`, `IsResizable =
false`, **documented** [2]) and sized by hand.

**WPF with C# — fallback.** Mature, the tray icon comes from WinForms
`NotifyIcon`, EarTrumpet proves the tray-flyout pattern. Costs: Fluent
look needs the WPF Fluent theme (.NET 9+), acrylic needs undocumented
composition calls, controls like `Expander` and `NumberBox` do not exist
and must be styled by hand. It would look less like Windows 11.

**C++ (WinUI 3 or Win32)** — rejected: two to three times the code for
the same result, and the protocol libraries would have to be written in
C++ too.

**decision:** WinUI 3 + C#. Spike 1 (§12) is the gate: if the tray + flyout
shell cannot be made to behave in a day, fall back to WPF with the same
core libraries — the core does not depend on the UI stack.

**Decided 2026-09-17: port the core, do not share it.** A shared
cross-language core (Rust with UniFFI, or the existing Swift built for
Windows behind a C shim) was considered and set aside. Both need an FFI
layer and a third toolchain that both apps would depend on, and for two
apps of this size the saving does not pay for that. The price of the port
is that speaker quirks are fixed twice; §5 mitigates it with identical
file names and shared fixtures. Every platform-specific piece (tray,
flyout, hotkeys, HUD, discovery, startup, persistence) is written against
the Windows API directly, not through an abstraction meant to serve both
platforms.

One rule from that discussion is kept, because it costs nothing: the
libraries expose state as snapshots and events, and the app wraps them
in its own observable. That is how the macOS `SpeakerStore` already
relates to its views, and it keeps a later move to a shared core
possible without touching the UI layers.

Dependencies: none beyond Microsoft's own. `Microsoft.WindowsAppSDK`
(the current stable release; which release line first supports
`net10.0-windows` targets is **to verify** in Spike 1, not assumed), `Microsoft.Windows.CsWin32` (compile-time source
generator for P/Invoke signatures), `CommunityToolkit.Mvvm`
(`ObservableObject`, the .NET equivalent of `@Observable`). Test
framework: xUnit.

### 3.1 Which ".NET" this means

Microsoft has used the name ".NET" for three different things. This plan
uses exactly one of them, and the names in the repo must not be mixed.

| Name | Versions | What it is | Used here? |
|---|---|---|---|
| **.NET Framework** | 1.0 – 4.8.1 | The original Windows-only runtime, shipped with Windows since 2002. Feature-frozen; only security fixes. Target monikers `net40`…`net481`. | **No.** WinUI 3 does not run on it, and it has no `dotnet` CLI or cross-platform build. |
| **.NET Core** | 1.0 – 3.1 | The cross-platform rewrite started in 2016. Target monikers `netcoreapp1.0`…`netcoreapp3.1`. All versions are out of support. | **No.** It is the ancestor of what is used, not a separate option. |
| **.NET** (no suffix) | 5, 6, 7, 8, 9, 10, … | .NET Core renamed. Microsoft dropped the word "Core" with .NET 5 (November 2020) and skipped version 4 so the numbers would not collide with .NET Framework 4.x. One release every November; even numbers are long-term support (LTS). Target monikers `net5.0`, `net6.0`, … `net10.0`, and `net10.0-windows10.0.xxxxx.0` for Windows API access. | **Yes: .NET 10.** |

Practical consequences:

- Everything under `apps/windows/` targets `net10.0` or
  `net10.0-windows10.0.22000.0`. A moniker that starts with `net4` or
  `netcoreapp` is wrong and must not appear.
- The `dotnet` CLI (`dotnet build`, `dotnet test`, `dotnet publish`) is
  the build tool on both the Mac and Windows. Visual Studio is optional.
- ".NET Standard" (`netstandard2.0/2.1`) is a compatibility API surface
  for libraries that must run on .NET Framework too. Nothing here needs
  it, so the libraries target `net10.0` directly and can use the full
  current API.
- Older web pages, Stack Overflow answers and NuGet packages that say
  ".NET Core", "netcoreapp" or "Framework 4.x" describe either the
  ancestor or the legacy line. Advice for ".NET Core 3.1" is usually
  still correct for .NET 10 apart from the moniker; advice for ".NET
  Framework" usually is not (different runtime, different WPF/WinForms
  builds, no WinUI 3).
- Related but separate: the **Windows App SDK** (WinUI 3 lives in it) is
  a NuGet package on top of .NET 10, not a .NET version. **WinRT** and
  **C#/WinRT** are the projection that lets .NET call the Windows APIs;
  the `-windows10.0.22000.0` part of the moniker pulls it in.

## 4. Minimum Windows version

**decision:** Windows 11 (build 22000) only. Reasons: Segoe Fluent Icons
and Mica are Windows 11 (**documented** [11][12]); one HUD position to get
right; one taskbar layout. Windows 10 would work with Acrylic (build
17763+, **documented** [11]) and Segoe MDL2 Assets, but nothing here
needs it. Reconsider only if a Windows 10 machine is the target.

## 5. Architecture and repo layout

A .NET solution at `apps/windows/`. The UI-free libraries mirror
`KefKit` and `RoonKit` file for file, so the two code bases can be
compared side by side and fixes ported both ways.

```
apps/windows/
├── KefNow.sln
├── Directory.Build.props            # LangVersion, nullable, warnings as errors
├── src/
│   ├── KefKit/                      # net10.0 — no Windows APIs; builds and tests on macOS too
│   │   ├── JsonValue.cs             # JSONValue
│   │   ├── KefClient.cs             # HttpClient: getData / setData / modifyQueue / pollQueue
│   │   ├── SpeakerApi.cs            # ISpeakerApi
│   │   ├── Models.cs                # KefPath, PhysicalSource, NetworkMedium, VolumeLimits, SpeakerStatus, PlaybackState, Controls, NowPlaying, TransportAvailability
│   │   ├── NowPlayingParser.cs
│   │   ├── EventLoop.cs             # IAsyncEnumerable<EventLoopEvent>, backoff 1,2,4,8,15 s
│   │   ├── SpeakerStore.cs          # ObservableObject; coalescing, echo suppression, cooldown
│   │   ├── SpeakerDiscovery.cs      # ISpeakerLocator + HTTP confirm (locator implementations live in the app)
│   │   ├── MediaKey.cs              # MediaKey, MediaKeyPress (decoder is Windows-specific, lives in the app)
│   │   ├── ReEnableBudget.cs
│   │   └── VolumeStep.cs
│   ├── RoonKit/                     # net10.0 — no Windows APIs
│   │   ├── Sood.cs                  # codec + SoodLocator over UdpClient
│   │   ├── MooMessage.cs
│   │   ├── MooSocket.cs             # IMooSocket + ClientWebSocket implementation (binary out, either in)
│   │   ├── MooConnection.cs         # request ids, routing, inbound ping, 45 s watchdog
│   │   ├── RoonModels.cs
│   │   ├── RoonSession.cs
│   │   ├── RoonStore.cs
│   │   └── PlaybackResolver.cs
│   └── KefNow/                      # net10.0-windows10.0.22000.0, WinUI 3, unpackaged, self-contained
│       ├── Program.cs               # single instance, then App
│       ├── App.xaml(.cs)            # no window at start; owns AppModel and TrayIcon
│       ├── AppModel.cs              # settings, stores, playback snapshot, hotkey dispatch (port of AppModel.swift)
│       ├── Settings.cs              # JSON file persistence
│       ├── Tray/TrayIcon.cs         # Shell_NotifyIcon, click routing, context menu
│       ├── Tray/TrayArtwork.cs      # cover thumbnail: async load, cancel stale loads (port of MenuBarArtwork)
│       ├── Tray/FlyoutWindow.cs     # borderless window, placement, deactivate-to-close, content sizing
│       ├── Views/RootView.xaml      # widget vs setup; settings replaces player
│       ├── Views/HeaderView.xaml, NowPlayingView.xaml, ScrubberControl.cs, TransportView.xaml,
│       │   VolumeView.xaml, VolumeRangeMarks.cs, SourcesView.xaml, SettingsView.xaml,
│       │   SetupView.xaml, SpeakerPickerView.xaml
│       ├── Style/LedPalette.cs, SourceStyle.cs, Glyphs.cs
│       ├── Hotkeys/VolumeHotkeys.cs # both switches, errors, watchdog
│       ├── Hotkeys/HotkeyWindow.cs  # hidden message window: WM_HOTKEY, hook messages
│       ├── Hotkeys/MediaKeyHook.cs  # WH_KEYBOARD_LL; callback reads HookGate and posts, nothing else
│       ├── Hotkeys/HookGate.cs      # the one volatile flag the hook reads; sole writer
│       ├── Hotkeys/VolumeHud.cs     # non-activating readout window
│       ├── Discovery/DnsSdSpeakerLocator.cs  # DnsServiceBrowse + DnsServiceResolve
│       ├── StartupRegistration.cs   # HKCU Run key
│       └── Assets/                  # app icon (.ico), tray glyphs light/dark
├── tests/
│   ├── KefKit.Tests/                # xUnit; fixtures linked from apps/macos/Tests/KefKitTests/Fixtures
│   │                                # StubHttpHandler (port of StubURLProtocol); one test asserts ≥ 7 fixtures are present
│   └── RoonKit.Tests/               # fixtures linked from apps/macos/Tests/RoonKitTests/Fixtures; FakeMooSocket
└── scripts/
    ├── publish.ps1                  # dotnet publish -c Release -r win-x64 (and win-arm64) self-contained
    └── install.ps1                  # publish, stop running copy, copy to %LOCALAPPDATA%\Programs\KEF Now, start
```

Rules carried over from the macOS design:

- The libraries have no UI and no Windows-only API, so `dotnet test` runs
  on the Mac. The app project is the only one that needs Windows.
- Fixtures are not copied. The test projects link the macOS fixture files
  with MSBuild `<Content Include="../../../macos/Tests/KefKitTests/Fixtures/*.json" Link="Fixtures/%(Filename)%(Extension)" CopyToOutputDirectory="PreserveNewest" />`, so both apps are tested against the same captured JSON.
- Concurrency: the UI thread is the `DispatcherQueue`; stores are touched
  only there (the macOS `@MainActor`). Network work is `async`; results
  hop back with `DispatcherQueue.TryEnqueue`.
- Same numbers everywhere: 100 ms coalescing, 2 s echo TTL, 2 s input
  cooldown, poll timeout 10 s (+5 s HTTP), backoff 1/2/4/8/15 s, Roon
  approval grace 1.5 s, watchdog 45 s, 300×300 cover art.
- Extension identity for Roon. The macOS app registers with the fixed id
  `tech.voska.kefnow` (`RoonSession.swift`, `RoonExtensionInfo.kefNow`;
  the 2026-09-15 spec still shows the pre-rename `com.fvoska.kefnow`).
  Roon identifies an extension by this id, so every machine that runs the
  app with the same id presents the same identity to the Core. What the
  Core does with two live connections under one id is not documented by
  Roon and has not been observed here (**to verify**, Spike 3).
  **Decided 2026-09-17 (owner):** the identity is per platform and per
  machine, on both platforms:

  ```
  extension_id  = tech.voska.kefnow.<os>.<hostname>     e.g. tech.voska.kefnow.windows.desk-pc
                                                          tech.voska.kefnow.macos.filips-macbook-pro
  display_name  = "KEF Now (<hostname>)"
  ```

  `<os>` is `windows` or `macos`. `<hostname>` is the machine's local
  name, lower-cased and reduced to `[a-z0-9-]` (Windows:
  `Environment.MachineName`, at most 15 characters, already in that
  alphabet; macOS: the Bonjour local host name, `Filips-MacBook-Pro`,
  not the user-facing computer name with spaces and apostrophes). Every
  Mac and every Windows PC then appears as its own entry under Roon →
  Settings → Extensions, needs its own Enable, and holds its own token.
  This does not depend on how the Core treats duplicate ids.

  Consequences to carry: renaming a machine changes its extension id, so
  Roon shows a new entry that needs Enable once more, and the old entry
  can be removed by hand; the stored token is for the old id, so the
  first `register` after a rename goes unanswered and the existing
  "awaiting approval" path (§2 of the Roon spec) handles it. Nothing else
  is keyed by hostname. The macOS side changes `RoonExtensionInfo.kefNow`
  in `RoonSession.swift` accordingly; that is a separate small macOS
  change, listed in §16.

- App identifiers follow the same split. The Windows app uses
  `tech.voska.kefnow.windows` for the `AppInstance` key, the Run value
  name and the log subsystem, and `KEF Now` for the settings folder and
  the Start menu entry. The macOS bundle id becomes
  `tech.voska.kefnow.macos` (owner decision, 2026-09-17), which is a
  second rename of the bundle id: the `UserDefaults` domain changes with
  it, so the macOS change must migrate the existing settings or accept a
  one-time setup screen, and the login item and the Accessibility record
  are re-granted, as after any rename. Listed in §16 as macOS work; the
  Windows app does not depend on it.

## 6. UI mapping

### 6.1 Tray and flyout behaviour

- Left click on the icon: toggle the flyout. Right click: context menu
  with "Open", "Settings" and "Quit" — that is what Windows users expect
  from a tray icon, and Quit stays in the Settings footer as on macOS.
  **decision:** or right click opens the flyout too, exactly as on macOS.
  Recommendation: the context menu; it is also the escape hatch if the
  flyout ever fails to show.
- The flyout is a `Window` with `OverlappedPresenter`: no border, no
  title bar, always on top, not resizable (**documented** [2]).
  `Window.Activated` with `Deactivated` closes it (the macOS `.transient`
  behaviour). It is `WS_EX_TOOLWINDOW` so it is not in the taskbar or
  Alt+Tab (**documented** [7]).
- Placement: `Shell_NotifyIconGetRect` gives the icon rectangle
  (**documented** [1]); the flyout sits above it, right-aligned, inside the
  monitor's work area, with the same 8–12 px gap Windows uses for its
  own flyouts. No caret; Windows flyouts have none.
- Backdrop: `DesktopAcrylicBackdrop` (**documented** [11]) to match the
  Mac popover's material. Corner radius from the presenter (Windows 11
  rounds top-level windows by itself).
- Width 320 epx, as on macOS. Height follows content (§6.2).

### 6.2 Sizing the flyout to its content

WinUI windows do not size to content. The plan is the same trick the
macOS app ended up with: the root element reports its desired size
(`SizeChanged` after `Measure`), and the window calls `AppWindow.Resize`
with that size plus the padding. Expect the same class of problem the
macOS app hit (wrapped captions measured short); the fix is to measure
after layout, not from an estimate. **to verify** in Spike 1.

### 6.3 Controls per view

| macOS view | Windows controls |
|---|---|
| `HeaderView` | `Grid`: two `Ellipse`s (ring stroke = LED colour, fill = connection colour), `TextBlock` Subtitle, gear `Button` (`FontIcon` E713, filled accent background while Settings is open), power badge `Button` (round, green/grey, `FontIcon` E7E8 white). Tooltips through `ToolTipService.ToolTip`. |
| `NowPlayingView` | `Image` 72×72 with `CornerRadius` 8 in a `Border`; placeholder `Border` with `FontIcon` (music note EC4F or the input glyph). Title `TextBlock` SubtitleTextBlockStyle two lines, artist, album (secondary), source line (caption). Scrubber below (§6.5), then two caption `TextBlock`s; the left one is a `HyperlinkButton`-styled plain button that toggles countdown. Placeholder: shimmer-free grey boxes and the connection caption. |
| `TransportView` | Three `Button`s (E892, E768/E769, E893), the middle one larger; caption line always reserved for the hint. |
| `VolumeView` | Mute `Button` (E767 / E74F), `Slider` 0…max with `TickPlacement="None"` and `StepFrequency="1"`, `VolumeRangeMarks` drawn on a `Canvas` under the track when limits are active, numeric `TextBlock` 30 px right-aligned, hint caption. |
| `SourcesView` | Horizontal `ItemsRepeater` with a `UniformGridLayout` (both in WinUI itself; the Community Toolkit's `UniformGrid` is not used, so the dependency list in §3 stays as it is) of buttons: glyph + caption, LED colour at 28 % fill and 1 px stroke when active; disabled and 50 % opacity during the cooldown. |
| `SetupView` / `SpeakerPickerView` | Title, caption, list of found speakers with "Use" buttons and a checkmark (E8FB) for the current one, `ProgressRing` + status caption, Search/Stop button, `TextBox` + Connect. |
| `SettingsView` | Four `Expander`s (Speaker, General, Volume, Roon) with the summary text in the header while collapsed; `ToggleSwitch` for on/off settings (Windows convention; macOS used checkboxes), `NumberBox` with compact spin buttons for limits and step, `ComboBox` for the Roon zone, status dot + caption, `TextBox` + Save for the Core address. Footer: "Reset KEF Now…" with the inline two-button confirmation, "Quit". |
| Error line | `TextBlock` caption, red, two lines max. |

### 6.4 Icons and colours

- Glyphs from Segoe Fluent Icons (**documented** code points [12]): Volume
  E767, Mute E74F, Play E768, Pause E769, Previous E892, Next E893,
  Settings E713, Power E7E8, Bluetooth E702, TV E7F4, USB E88E, Ethernet
  E839, Wi-Fi E701, Speakers E7F5, MusicNote EC4F, ChevronRight E76C,
  Accept E8FB, Sync E895. Optical, coaxial and aux have no glyph in the
  font; use Speakers E7F5 for optical and coaxial and Volume E767 for aux,
  or draw three small paths. **decision** on taste.
- LED colours: the same hex values as `LEDPalette.swift` (from the LSX II
  manual §17.4), copied into `LedPalette.cs`.
- Tray icon: the macOS glyph (`MenuBarGlyph.swift`) redrawn as a 16/32 px
  `.ico` in a light and a dark variant. The taskbar theme is read from
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize\SystemUsesLightTheme`
  and re-read on `WM_SETTINGCHANGE`; **to verify** that this is the value
  the taskbar follows. The cover thumbnail is drawn with
  `System.Drawing` into a bitmap at `SM_CXSMICON` and converted with
  `GetHicon`, rounded corners as on macOS.

### 6.5 Scrubber

A custom `Control`: track `Rectangle`, fill `Rectangle`, knob `Ellipse`
shown on hover or drag when seeking is allowed. `PointerPressed` captures
the pointer, `PointerMoved` updates the dragged position and the left
time label, `PointerReleased` sends one seek. Read-only on the KEF path,
as on macOS.

## 7. Discovery on Windows

Speaker (Bonjour on macOS):

- Primary: Win32 `DnsServiceBrowse` for `_airplay._tcp.local`, then
  `DnsServiceResolve` per instance, which returns host name, IP address
  and TXT records (**documented** [3]). Keep instances whose TXT has
  `manufacturer=KEF`, take the IPv4 address, confirm over HTTP by reading
  `settings:/deviceName` and `settings:/kef/host/modelName`, exactly as
  `SpeakerDiscovery.confirm` does. Minimum Windows 10 (**documented** [3]).
- Not used: `Windows.Networking.ServiceDiscovery.Dnssd.DnssdServiceWatcher`
  — Microsoft's page says it "is not supported and may be altered or
  unavailable in the future" and it exposes no IP address (**documented**
  [3]). The `DeviceWatcher` + DNS-SD AQS route exists but its protocol
  GUID and property keys were not confirmed in the docs; kept as a
  fallback to look up only if `DnsServiceBrowse` fails Spike 3.
- Last resort: our own mDNS query on UDP 5353. Windows' own resolver
  already binds that port, so this may need `SO_REUSEADDR` and may still
  miss replies. **to verify** only if needed.

Roon Core (SOOD):

- Same UDP query to `239.255.90.90:9003` and `255.255.255.255:9003` from a
  `UdpClient` with broadcast enabled, replies read until the 2 s deadline.
- **to verify:** whether Windows Defender Firewall lets the unicast
  replies in. Replies come from the Core's address, not the multicast
  address the query went to, so stateful matching may not apply; on a
  network profile of "Public" it likely will not. The manual Core address
  field is the same escape hatch as on macOS. The Spike 3 result decides
  whether `install.ps1` adds an inbound UDP rule for the exe (needs an
  elevated prompt) or the README just tells the user.

## 8. Volume hotkeys on Windows

This is the part the owner flagged. The end result is the same — the keys
move `player:volume` and the OS output level does not change — but the
mechanisms and the failure modes differ.

### 8.1 Chord (Ctrl+Alt+Up / Ctrl+Alt+Down)

- `RegisterHotKey(hwnd, id, MOD_CONTROL | MOD_ALT, VK_UP/VK_DOWN)` on a
  hidden message window. No permission. `WM_HOTKEY` arrives repeatedly
  while the key is held unless `MOD_NOREPEAT` is passed (**documented**
  [5]), so the macOS `KeyRepeater` and its hardware-state guard are not
  needed: Windows repeats at the user's own keyboard rate and stops when
  the key is released.
- Registration fails when another app owns the combination
  (**documented** [5]); show "Another app already uses this shortcut", as
  on macOS. **to verify:** on machines with Intel graphics, Ctrl+Alt+Arrow
  has historically been the display-rotation hotkey; if the spike hits
  this, the fix is a different fixed chord or, better than macOS today, a
  recordable one.

### 8.2 Volume keys (the different approach)

macOS: an event tap that needs Accessibility permission; the app watches
the permission and macOS disables the tap when the callback is slow,
which the app sees and re-enables under a budget.

Windows: a low-level keyboard hook, `SetWindowsHookEx(WH_KEYBOARD_LL)`.
Returning nonzero from the hook procedure stops the key from reaching
the rest of the chain and any window (**documented** [6]) — the shell
never sees the key, so the system volume does not change and the
Windows volume OSD does not appear. No permission or manifest entry is
needed (**documented** [6]: none is listed).

The differences that shape the design:

1. **Hard time budget, silent removal.** The hook must return within
   `LowLevelHooksTimeout`, capped at 1000 ms; when it does not, "on
   Windows 7 and later, the hook is silently removed without being
   called" and the app gets no notification (**documented** [6]). The
   macOS tap at least reports `tapDisabledByTimeout`. Therefore the hook
   procedure does nothing but decide and post: it reads one cached
   `volatile bool acceptsVolumeWrites` (written on the UI thread from
   `SpeakerStore.acceptsVolumeWrites` and `muteHeldBySource`), decides
   swallow or pass, and posts a `WM_APP` message to the hidden window.
   All speaker writes and the HUD happen there. No lock, no allocation,
   no network on the hook path.
2. **Health check instead of permission watchdog.** Since removal is
   silent, `VolumeHotkeys` re-installs the hook (unhook + hook, both
   cheap) after every resume from sleep (`WM_POWERBROADCAST`,
   `PBT_APMRESUMEAUTOMATIC`) and on a timer while the setting is on. The
   timer is a guess at an unobservable failure, so it is made observable:
   each re-install logs the return value of `UnhookWindowsHookEx` for the
   old handle. A `false` return means Windows had already removed the
   hook, and that is the only signal there is. The interval starts at
   60 s — short enough that a removed hook costs at most a minute of
   keys going to Windows, long enough to be invisible in the log —
   and is tuned or removed after the log has shown, over a few weeks of
   use, whether removals happen at all. **to verify** that a re-install
   while a key is held has no visible side effect. `ReEnableBudget`
   stays, now guarding the re-install path against a hook that fails to
   install repeatedly; past the budget the setting shows "Windows keeps
   refusing the keyboard hook, so KEF Now stopped using the volume
   keys", the analogue of the macOS message. The `volatile` gate flag
   read by the hook has one owner, a `HookGate` type, which is the only
   writer; the store publishes one derived property and the gate mirrors
   it, so a new condition in the store cannot be forgotten on the hook
   side.
3. **Auto-repeat and mute.** The hook sees every `WM_KEYDOWN` of the
   repeat, with no repeat flag in `KBDLLHOOKSTRUCT`; volume up/down use
   every one (that is the repeat behaviour macOS has), mute is acted on
   only for the first down after a `WM_KEYUP` — the hook keeps a
   per-key "is down" bit, which gives the same "holding mute does not
   toggle" rule as `MediaKeyDecoder`.
4. **Elevated windows.** UIPI stops lower-integrity processes from
   sending input to higher-integrity windows (**documented** [6], general
   statement); whether a non-elevated hook also stops *receiving* the
   keys while an elevated window (Task Manager, an admin console) is in
   the foreground is **to verify** in Spike 2. If it does, that is a
   parity gap with no clean fix: the keys act on the Windows volume for
   as long as the elevated window is in front. Running KEF Now elevated
   is not an acceptable fix; a `uiAccess` manifest needs a signed binary
   in Program Files. Document the gap in the README if it exists.
5. **Fall-through rule** is identical: no speaker configured, connection
   not `connected`, standby, or AirPlay holding the mute → the hook calls
   `CallNextHookEx` and Windows handles the key, so the PC always keeps a
   working volume key.
6. **What the user does not get:** no permission prompt, nothing to
   grant after each install, no Accessibility list entry. The macOS
   `tccutil reset` step in the install script has no Windows counterpart.

Alternative considered and rejected: `RegisterHotKey` for
`VK_VOLUME_UP/DOWN/MUTE`. The virtual keys can be registered
(**documented** [5]), but the docs do not say the system stops handling
the key when a hotkey claims it, and the volume keys' shell handling is
not documented at all (report item 8). The hook path is the documented
way to stop delivery, so it is the plan; Spike 2 can try `RegisterHotKey`
as a one-line experiment because it would remove the timeout problem
entirely if it turns out to swallow the key.

### 8.3 On-screen readout (HUD)

Swallowing the key also swallows Windows' own volume OSD, so the app
draws its own, as on macOS.

- A second WinUI `Window` with `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`
  added through `SetWindowLongPtr`, shown with `SetWindowPos(HWND_TOPMOST,
  SWP_NOACTIVATE | SWP_SHOWWINDOW)` so it never takes focus and is not in
  the taskbar or Alt+Tab (**documented** [7]); `WM_MOUSEACTIVATE` returns
  `MA_NOACTIVATE` (**documented** [7] remark). Acrylic backdrop, rounded
  corners, 1.2 s visible then a 250 ms fade, same content as
  `VolumeHUDView`: device name, level or "muted", quiet and loud speaker
  glyphs (E993 / E995), the bar, and the limit marks row when limits are
  active.
- Position: where Windows 11 puts its own volume OSD — above the
  taskbar, centred on the monitor holding the pointer (Windows 11 22H2+
  moved it there from the top left). **to verify** by observation on the
  target build, then match it. `MonitorFromPoint` + `GetMonitorInfo`
  work area give the anchor.

### 8.4 Step, limits, coalescing

`VolumeStep`, `VolumeLimits` and `SpeakerStore.SetVolume` coalescing are
ported unchanged; key repeat at Windows' fastest setting (~30 Hz) is well
inside the 100 ms coalescing window.

## 9. Persistence, start at login, single instance

- Settings: one JSON file, `%LOCALAPPDATA%\KEF Now\settings.json`, with
  the same keys as the macOS `UserDefaults` (`kefHost`, `menuBarArtwork`
  → `trayArtwork`, `volumeMin/Max/Step`, `volumeChord`, `volumeKeys`,
  `roonZoneID`, `roonCoreAddress`, `roonTokens`, `progressCountdown`,
  `settingsSection.*`). Written atomically (temp file + rename). Reset
  deletes the file and unregisters startup, then shows Setup. The Roon
  token is stored at the same level as on macOS (plain settings), which
  matches the Roon reference client.
- Start at login: a string value `KEF Now` under
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` with the quoted
  exe path (**documented** [4]). Re-written on every launch while the
  toggle is on, so moving the app does not break it (an improvement over
  the macOS caveat). Windows lets the user disable startup items in
  Task Manager; that state lives under `…\Explorer\StartupApproved\Run`
  and is not documented for reading — **to verify** whether reflecting it
  in Settings ("disabled in Task Manager") is worth it; otherwise the
  toggle only shows whether the Run value exists.
- Single instance: `AppInstance.FindOrRegisterForKey("tech.voska.kefnow.windows")`
  in `Main` before any XAML; a second launch redirects and exits
  (**documented** [9]). Redirected activation opens the flyout, so
  double-clicking the exe again behaves like clicking the tray icon.

## 10. Packaging and install

- `dotnet publish -c Release -r win-x64 --self-contained` with
  `WindowsAppSDKSelfContained=true` (**documented** [10]); one folder,
  no runtime install, no MSIX, no certificate. ARM64 is a second RID for
  an Arm VM (§13).
- `install.ps1`: publish, stop a running `KEF Now.exe`, copy the folder to
  `%LOCALAPPDATA%\Programs\KEF Now`, start it. Optional
  `-Shortcut` adds a Start menu shortcut. Mirrors `local-setup.sh`.
- SmartScreen is not involved for a locally built exe (no Mark of the
  Web). Windows Defender Firewall may prompt for the SOOD socket on first
  use; §7 covers it.
- Repo-root `Makefile` gains nothing (it is for macOS); a `README.md` in
  `apps/windows/` documents build, install and behaviour notes as
  `apps/macos/README.md` does.

## 11. Error handling

The same cases and the same behaviour as sections 5 of the two macOS
specs: setup screen when no host, "Connecting…" with retry and no
dialogs, amber dot while reconnecting, revert on failed writes, invalid
path logged once, placeholder cover on art failure, standby disables
transport and slider but not inputs. Roon: searching / awaiting approval
/ reconnecting captions, fall back to KEF at once on loss, control
failures in the error line. Logging goes to `Debug` plus a rolling text
file `%LOCALAPPDATA%\KEF Now\log.txt`, the trick the widget spike relied
on because `log show` was useless; on Windows ETW is the same kind of
pain.

New on Windows: the hotkey health check message (§8.2), the firewall
note for SOOD (§7), the elevated-window gap if confirmed (§8.2), and
two cases macOS gets from `URLSession` for free:

- **Sleep and resume.** A long poll or WebSocket suspended with the
  machine may sit on a dead connection until its own timeout (15 s for
  the poll, 45 s for the MOO watchdog). On `WM_POWERBROADCAST` resume the
  app cancels the in-flight poll and closes the socket, so both loops
  take their normal reconnect path at once instead of waiting.
- **Network change.** `NetworkChange.NetworkAddressChanged` (a Wi-Fi
  switch, a cable pulled) does the same cancel, so `HttpClient` does not
  keep a pooled connection to an address that no longer routes.

Both are one handler each in `AppModel`; the libraries only need a
`Restart()` on the event loop and the Roon session, which they already
have for the host-change case.

## 12. Spikes before building (run first, in order)

All are throwaway; record results in this file's "Spike results" section
and in `docs/quirks.md` if anything surprises. Each is meant to take
hours, not days.

1. **Tray + flyout shell in WinUI 3, unpackaged.** First confirm the
   toolchain: `dotnet --version` reports 10.x and a `net10.0-windows10.0.22000.0`
   project restores with the chosen `Microsoft.WindowsAppSDK` version.
   Then: tray icon appears, left click opens a borderless acrylic window
   next to the icon, it closes on deactivation, it resizes to a content
   block whose height changes, right click shows a context menu,
   `NIM_MODIFY` swaps the icon to a generated bitmap. Gate for the WinUI 3
   vs WPF decision (§3).
2. **Keyboard hook.** `WH_KEYBOARD_LL` swallowing `VK_VOLUME_UP` while a
   normal window and then an elevated window (Task Manager) are in the
   foreground; confirm the Windows OSD does not show and the system
   volume does not move; confirm the pass-through path shows the OSD
   again. Time the callback. Try `RegisterHotKey(VK_VOLUME_UP)` for one
   minute to see whether it swallows. Check for a Ctrl+Alt+Arrow clash.
   Observe where Windows 11 draws its own OSD on this build.
3. **Discovery and Roon identity.** `DnsServiceBrowse("_airplay._tcp.local")` +
   `DnsServiceResolve` lists the LSX II LT with `manufacturer=KEF` and an
   IPv4 address. SOOD query from a `UdpClient` receives the Core's reply
   with the firewall on its default settings on a Private profile; then
   on Public. Also: register two instances with the same `extension_id`
   from two machines (the Mac app and the spike, or two copies of the
   spike) and record what the Core shows under Settings → Extensions and
   whether the second `register` gets a `Registered` reply. The
   per-machine identity in §5 is decided regardless; this records what
   the collision looks like, so a stale entry after a hostname change is
   recognised for what it is.
4. **Development environment.** Windows 11 in a VM on the Mac (or a PC):
   bridged networking so mDNS and SOOD multicast reach the LAN; the
   speaker's HTTP API answers from inside the VM; `pollQueue` long-poll
   survives. See §13.

Decision after the spikes: 1 fails → WPF. 2 shows the elevated gap →
document it. 2 shows `RegisterHotKey` swallows → use it for the volume
keys and drop the hook. 3 fails on `DnsServiceBrowse` → look up the
`DeviceWatcher` DNS-SD route. 3 fails on SOOD → add the firewall rule to
`install.ps1` or rely on the manual address.

## 13. Development environment

The owner works on a Mac. The libraries build and test there with the
.NET SDK. The app needs Windows: a Windows 11 Arm VM (Parallels or UTM)
on Apple silicon runs WinUI 3 on ARM64 and can bridge to the LAN; a
spare PC is simpler for the hook and OSD work because a VM's keyboard
routing can interfere with low-level hooks. **to verify** in Spike 4
which one is used. Visual Studio 2022 with the Windows App SDK workload,
or the .NET SDK + `winget install Microsoft.WindowsAppRuntime` and VS
Code, both work for unpackaged builds.

## 14. Implementation phases

Each phase ends with tests green and something the owner can click.
Detailed tasks come from the writing-plans step after this document is
approved.

1. **Spikes** (§12) and the WinUI/WPF decision.
2. **KefKit.NET** — port with tests on the linked fixtures; `dotnet test`
   on the Mac. Same public surface as `KefKit`.
3. **RoonKit.NET** — port with tests (`FakeMooSocket`, scripted
   transcripts). The live test (`ROON_LIVE=1`) ported as an opt-in.
4. **App shell** — tray icon, flyout window, setup screen, discovery,
   header, now playing, transport, volume, inputs, error line, standby
   and loading states. KEF-only.
5. **Settings** — expanders, speaker section, general (tray art, start at
   login), volume limits and step, reset, quit, persistence.
6. **Roon** — zone picker, status, core address, resolver wiring,
   scrubber seeking, cover art from the Core.
7. **Volume hotkeys** — chord, keyboard hook, health check, HUD,
   fall-through, Settings rows and messages.
8. **Packaging and docs** — `publish.ps1`, `install.ps1`, `apps/windows/README.md`,
   root README link, `docs/ideas/os-volume-sync.md` note that the
   Windows no-driver fallback (its option 3) now exists.

## 15. Risks and open decisions

Risks:

- WinUI 3 tray-app friction (no tray API, window sizing) — Spike 1, WPF
  fallback.
- Silent hook removal — periodic re-install, budget, visible message.
- Elevated foreground windows keep the keys — possible parity gap.
- Firewall blocks SOOD replies — manual address; optional inbound rule.
- Two apps, one protocol: fixes must be ported both ways. Mitigation: the
  same file names and the linked fixtures; a note in both READMEs.

Decisions for the owner (recommendations in bold):

1. UI stack: **WinUI 3 + C#**, WPF fallback.
2. Minimum OS: **Windows 11**.
3. Right click: **context menu** (Open, Settings, Quit) vs the flyout.
4. Roon extension identity: **decided** — `tech.voska.kefnow.<os>.<hostname>`
   / "KEF Now (<hostname>)" on both platforms; app identifiers
   `tech.voska.kefnow.windows` and `tech.voska.kefnow.macos` (§5).
5. Settings toggles: **`ToggleSwitch`** (Windows convention) vs
   `CheckBox` (closer to the Mac).
6. Glyphs for optical/coaxial/aux, which the font lacks (§6.4).

## 16. Docs to update alongside

- `README.md`: link `apps/windows/`.
- `apps/windows/README.md`: build, install, behaviour notes, hotkey
  differences (§8), firewall note.
- `docs/ideas/os-volume-sync.md`: the Windows keys-only fallback exists
  once phase 7 ships; the slider still does not follow.
- `docs/quirks.md`: anything Windows-specific observed in the spikes.
- `docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`: the
  extension id there is the pre-rename `com.fvoska.kefnow`; add a one-line
  correction to `tech.voska.kefnow` so it is not copied again.
- `apps/macos/README.md`: mention the Windows sibling and that speaker
  fixes are ported both ways; document the per-machine Roon identity once
  the macOS side adopts it.
- macOS follow-up (separate change, not part of the Windows work):
  `RoonExtensionInfo.kefNow` → `tech.voska.kefnow.macos.<hostname>` with
  display name "KEF Now (<hostname>)"; bundle id → `tech.voska.kefnow.macos`
  in `Info.plist`, `bundle.sh`'s `tccutil` line, the `Logger` subsystems,
  and `AppModel.reset()`'s fallback domain, with a one-time copy of the
  old `UserDefaults` domain so settings survive the rename. Update the
  2026-09-15 Roon spec's identity paragraph at the same time.
- `.gitignore`: `apps/windows/**/bin/`, `apps/windows/**/obj/`, and the
  publish output folder.

## References (read 2026-09-17)

1. Shell_NotifyIcon, NOTIFYICONDATA, Shell_NotifyIconGetRect, GetSystemMetrics —
   https://learn.microsoft.com/windows/win32/api/shellapi/nf-shellapi-shell_notifyiconw ,
   https://learn.microsoft.com/windows/win32/api/shellapi/nf-shellapi-shell_notifyicongetrect ,
   https://learn.microsoft.com/windows/win32/shell/notification-area
2. OverlappedPresenter (border, title bar, always on top, resizable) —
   https://learn.microsoft.com/windows/apps/develop/ui/manage-app-windows
3. DnsServiceBrowse / DnsServiceResolve; DnssdServiceWatcher deprecation note —
   https://learn.microsoft.com/windows/win32/api/windns/nf-windns-dnsservicebrowse ,
   https://learn.microsoft.com/windows/win32/api/windns/nf-windns-dnsserviceresolve ,
   https://learn.microsoft.com/uwp/api/windows.networking.servicediscovery.dnssd.dnssdservicewatcher
4. Run and RunOnce registry keys —
   https://learn.microsoft.com/windows/win32/setupapi/run-and-runonce-registry-keys
5. RegisterHotKey, MOD_NOREPEAT, already-registered failure —
   https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-registerhotkey
6. LowLevelKeyboardProc: nonzero return swallows; LowLevelHooksTimeout ≤ 1000 ms; silent removal on Windows 7+ —
   https://learn.microsoft.com/windows/win32/winmsg/lowlevelkeyboardproc ;
   UIPI general statement —
   https://learn.microsoft.com/troubleshoot/windows-server/windows-security/disable-user-account-control
7. WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WM_MOUSEACTIVATE remark, SetWindowPos flags —
   https://learn.microsoft.com/windows/win32/winmsg/extended-window-styles ,
   https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-createwindowexa ,
   https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setwindowpos
8. ClientWebSocket binary frames —
   https://learn.microsoft.com/dotnet/api/system.net.websockets.websocketmessagetype
9. AppInstance single instancing for unpackaged apps —
   https://learn.microsoft.com/windows/apps/windows-app-sdk/applifecycle/applifecycle-instancing
10. Unpackaged WinUI 3 deployment, self-contained runtime —
    https://learn.microsoft.com/windows/apps/package-and-deploy/unpackage-winui-app ,
    https://learn.microsoft.com/windows/apps/package-and-deploy/deploy-overview
11. Mica and Acrylic backdrops, minimum versions —
    https://learn.microsoft.com/windows/apps/develop/ui/materials
12. Segoe Fluent Icons code points —
    https://learn.microsoft.com/windows/apps/design/iconography/segoe-fluent-icons-font

Not confirmed in the docs and therefore tagged **to verify** above: that
`RegisterHotKey` on a volume key stops the shell from handling it; that a
non-elevated low-level hook misses keys aimed at an elevated window; the
`DeviceWatcher` DNS-SD protocol GUID and property keys; how the shell
routes the volume keys to the default endpoint.

## Spike results

Empty until the spikes in §12 run.
