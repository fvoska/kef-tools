# Idea: KEF Now desktop widget (macOS)

Status: **parked, spike done**. Written 2026-09-15 after a throwaway
build was installed and exercised against the live speaker and Roon
Core for about 40 minutes. Everything below marked **verified** was
observed in that run (macOS 26.6.2, Xcode 26.6). The spike code itself
was not kept; the shape it needs is recorded here so it does not have
to be rediscovered.

## Goal

A WidgetKit widget on the desktop / Notification Center that shows what
the speaker is playing (cover, title, artist, album, elapsed time,
volume) with play/pause, previous and next buttons. The widget must not
duplicate the app's logic: the running menu bar app already owns the
speaker event loop, the Roon session and the source resolver
(`PlaybackResolver`), so the widget talks to **that process**. Roon is
optional exactly as in the app: the widget shows whatever the app
resolved, KEF-only or Roon.

## Findings

### 1. Buttons run inside the menu bar app (**verified**)

A widget button is an App Intent. By default the system performs it in
the widget extension process. If the intent conforms to
`AudioPlaybackIntent` (macOS 14+), the system performs it **in the
containing app's process** instead (Apple, "Adding interactivity to
widgets and Live Activities"). Verified: four pause/play clicks were
logged as `perform playPause in process=KEF Now`, the handler installed
by the app was set, `AppModel.playPause()` ran, and the widget showed
the new state about two seconds later.

Consequences:

- No XPC, no App Group command queue, no Darwin notifications, no
  speaker or Roon code in the extension. The intent calls the app model.
- The intent type must be compiled into **both** targets (the app and
  the extension) so both have its App Intents metadata. A shared source
  folder compiled into each target is enough; a library is not needed.
- The app process is found by bundle identifier. If the app is not
  running, the system launches it (LSUIElement, so nothing visible).
- Spike wiring: a `@MainActor` global `WidgetCommandHub.handler`
  closure set by the app at launch; `perform()` looks it up and calls
  it. In the extension process it is nil, which is how the spike proved
  where it ran.

### 2. App → widget data path (**verified**)

The app mirrors its resolved playback into the App Group container and
asks WidgetKit to reload:

- `snapshot.json` (title, artist, album, source line, status, transport
  availability, elapsed/duration ms, volume, mute, cover stamp, capture
  time) and `cover.jpg` (downscaled to 300 px), both in
  `FileManager.containerURL(forSecurityApplicationGroupIdentifier:)`.
- `WidgetCenter.shared.reloadTimelines(ofKind:)` after each write.
- The bridge observes `AppModel.playback`, `store.volume`, `isMuted`,
  `status`, `connection` with `withObservationTracking`, debounces
  400 ms, and reloads only when a **reload key** changes: every field
  except elapsed time. Elapsed time is animated in the widget with
  `Text(timerInterval:)` from `capturedAt - elapsed`, so the clock costs
  no reloads.
- Timeline policy `.never`; the app is the only source of reloads.
- Latency: the widget's `getTimeline` ran within the same second as the
  push in almost every case; worst observed delay 6 s (first launch of
  the extension).

Known wart from the spike: the intent handler forces a sync after the
transport call *and* the observer fires on the echoed state, so two
pushes land in the same second. WidgetKit merges them, but the real
bridge should coalesce (one debounced path, no forced sync).

### 3. Refresh budget (**verified, contrary to the worry**)

Apple documents a budget of 40–70 reloads per widget per day, and says
app-requested reloads count. Probe: the app forced a reload every 30 s
for ~40 min while the widget was on the desktop.

| Measured | Value |
|---|---|
| Reloads pushed by the app | 112 |
| Timelines built by the widget | 105 (the rest were same-second duplicates) |
| Worst push → timeline delay | 6 s |
| Throttled reloads | 0 |

Reloading on every track or state change is fine in practice while the
app runs. Keep volume out of the reload key, or debounce it, only as a
courtesy; it was not needed for the widget to keep up. Caveat: measured
on one machine on one day; the budget is documented as adaptive.

### 4. Packaging needs an Xcode project (**verified**)

The current build is pure SwiftPM plus `scripts/bundle.sh`. A widget is
an app extension (`.appex` in `Contents/PlugIns`), and interactive
widgets need the `appintentsmetadataprocessor` step that writes
`Metadata.appintents` into both bundles. Xcode runs it; SwiftPM does
not. Working setup from the spike, generated with
[XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install
xcodegen`, `xcodegen generate` in the folder that holds `project.yml`):

```yaml
name: KefNow
options:
  deploymentTarget: { macOS: "14.0" }
settings:
  base:
    SWIFT_VERSION: "5.10"
    CODE_SIGN_STYLE: Manual
    CODE_SIGN_IDENTITY: "-"        # signed properly afterwards, see §5
packages:
  KefNowKit: { path: .. }          # the existing SwiftPM package
targets:
  KEF Now:
    type: application
    platform: macOS
    sources: [../Sources/KefNow, ../Sources/KefWidgetShared]
    dependencies:
      - { package: KefNowKit, product: KefKit }
      - { package: KefNowKit, product: RoonKit }
      - { target: KefNowWidget }   # XcodeGen adds the embed-extension phase
    settings:
      base:
        INFOPLIST_FILE: ../Support/Info.plist
        PRODUCT_BUNDLE_IDENTIFIER: tech.voska.kefnow
        PRODUCT_NAME: KEF Now
        CODE_SIGN_ENTITLEMENTS: App.entitlements
  KefNowWidget:
    type: app-extension
    platform: macOS
    sources: [../Widget, ../Sources/KefWidgetShared]
    settings:
      base:
        INFOPLIST_FILE: Widget-Info.plist
        PRODUCT_BUNDLE_IDENTIFIER: tech.voska.kefnow.widget
        CODE_SIGN_ENTITLEMENTS: Widget.entitlements
        APPLICATION_EXTENSION_API_ONLY: YES
```

- The bundle id became `tech.voska.kefnow` on 2026-09-16. The spike below
  ran under the old `com.fvoska.kefnow`, so the App Group string in §5 and
  the LaunchServices note in §6 are quoted as they were observed; read
  them with the new id in mind.
- The package stays the source of truth for `KefKit`, `RoonKit` and the
  tests; the Xcode project only packages. `swift test` keeps working.
- Widget `Info.plist` needs `NSExtension` →
  `NSExtensionPointIdentifier = com.apple.widgetkit-extension` and
  `CFBundlePackageType = XPC!`.
- Build: `xcodebuild -project … -scheme "KEF Now" -configuration Release
  CODE_SIGNING_ALLOWED=NO build`, then sign by hand (§5). The generated
  `.xcodeproj` can be git-ignored; `project.yml` is the checked-in file.

### 5. Signing and App Group (**verified**)

- Both bundles need `com.apple.security.application-groups` =
  `D4L9BUGPMF.com.fvoska.kefnow`. The Team-ID prefix (personal team
  `D4L9BUGPMF`, the "Apple Development: filip.voska@infinum.hr"
  identity) is what macOS 15+ checks; a `group.` prefix would trigger
  the cross-app data prompt.
- The extension is sandboxed (`com.apple.security.app-sandbox`); the app
  stays unsandboxed as today. Both read the same group container.
- Ad-hoc signing (`codesign -s -`, what `bundle.sh` does now) cannot
  carry an App Group, so the widget build must use the real identity.
  Sign inside-out, no `--deep`:

```bash
codesign --force --sign "$ID" --entitlements Widget.entitlements "…/PlugIns/KefNowWidget.appex"
codesign --force --sign "$ID" --entitlements App.entitlements "…/KEF Now.app"
```

- No provisioning profile was needed for the App Group on macOS.

### 6. Only one registered copy of the app may exist (**verified, cost an hour**)

LaunchServices resolves `com.fvoska.kefnow` to *any* copy it has seen:
`apps/macos/build/KEF Now.app`, Xcode's DerivedData products, the
scratch build. During the spike a stale copy without the intent was
launched for the button click (so nothing happened), and later the
extension was launched from a deleted build folder. `pluginkit -m -v -p
com.apple.widgetkit-extension` shows which `.appex` is registered;
`lsregister -dump | grep "KEF Now.app"` shows every registered copy.
The install script must `lsregister -u` (or delete) old copies and
`lsregister -f` the installed one, then kill any running
`KefNowWidget.appex` process so the system relaunches it from the new
path.

### 7. Debugging

`log show` returned nothing for any process on this machine, so the
spike diagnosed through a plain text log file in the group container
written by both processes (`intent-log.txt`). Keep that trick.

## What the real implementation would be

1. `Xcode/project.yml` + entitlements + widget `Info.plist` next to the
   package; `bundle.sh` grows a `--widget` path (xcodebuild, sign with
   the identity, `lsregister` hygiene). `make install` keeps working.
2. `Sources/KefWidgetShared`: `WidgetSnapshot` (Codable), group
   container paths, `TransportIntent: AudioPlaybackIntent` with a
   `TransportAction` parameter, `WidgetCommandHub`.
3. `Sources/KefNow/WidgetBridge.swift`: observer → debounced snapshot
   write + cover download + `reloadTimelines`; installs the intent
   handler that calls `AppModel.playPause/next/previous`.
4. `Widget/`: `WidgetBundle`, `StaticConfiguration`, small and medium
   families, `containerBackground(.fill.tertiary, for: .widget)`,
   `Button(intent:)` transport row, timer text for elapsed time,
   states for standby / offline / physical input.
5. Unit tests for the snapshot builder (`PlaybackSnapshot` →
   `WidgetSnapshot`) and the reload key.

Not in scope until asked: volume control from the widget (would need a
`SetValueIntent` and a slider-less UI), input buttons, Lock Screen /
iPhone widgets.
