# Omarchy plugin: event-driven with RxJS, and a Settings window

Date: 2026-12-20. Scope: `apps/omarchy/fvoska.kef-now` only. The macOS app
is not changed: its menu bar icon already draws from the same `model.cover`
as the popover.

## Why

The plugin keeps state in many QML properties and imperative handlers in
`Service.qml` (1240 lines) and `Panel.qml` (1493 lines). Some facts have more
than one owner, so parts of the UI can disagree. The known case: the card and
the bar icon each load the cover URL with their own `Image`. The bar has a
retry, and the card has none. One load can fail while the other works, so the
card shows the cover and the bar does not.

The user wants:

- an event-driven design in Rx style (RxJS),
- a clear split between pure state changes and side effects,
- one source of truth for each fact,
- Settings in its own window that floats by default and that the user can tile.

## Goals

- Every input becomes an event on one stream.
- One state object is the only owner of what the plugin knows. A pure
  reducer folds events into it.
- Pure selectors give what each surface shows (bar, card, settings window,
  IPC `status`). Two surfaces that show the same fact read the same selector.
- Side effects (HTTP, processes, files, keyring, timers, logs, OSD) run in
  Rx streams that react to events and state and send events back.
- The cover is fetched once. The bar and the card show the same local file.
- Settings moves from the card into a `FloatingWindow`, opened from the card
  (S key or button) and over IPC.
- The behavior in `apps/omarchy/README.md` stays the same, except where this
  document says it changes.

## Non-goals

- No change to the speaker protocol, Roon helper (`bin/kef-now-roon`),
  `bin/kef-now`, IPC names or the settings file format.
- No new features apart from the Settings window.
- No macOS changes.

## Anti-goals

- Two places that both decide the same thing (for example, "is a cover
  shown?") in any form.
- QML bindings that compute product rules. QML only reads selector output
  and dispatches events.
- A refactor that cannot be checked step by step. Each step must leave the
  plugin working in the shell.

## Constraints found in a spike (2026-12-20)

The spike ran in the scratchpad against Quickshell 0.3.2 and Qt 6.12.1:

- RxJS 7.8.2, bundled by esbuild, runs in the shell. Subjects, `scan`,
  `combineLatest`, `switchMap`, `debounceTime`, `throttleTime`, `timer`,
  `interval` and promise interop all give the same output as in node.
- The shell's JS has no `setTimeout`/`setInterval` and no `globalThis`. The
  bundle gets a shim (esbuild `--inject`) that sends timers to a host that
  QML installs once (`Rx.installTimers({ start, stop })`, built on a `Timer`
  component).
- Engine bug, in ES modules (`.mjs`) only: `return x = f()` (also with a
  property target, and as an arrow expression body) drops the assignment when
  the right side contains a call. This broke `throttleTime`'s trailing value.
  The same code works in a plain QML `.js` file and in inline QML. The cause
  inside V4 is not known; only the trigger shape is verified.
  - Decision: ship RxJS as a plain QML JS library (`esbuild --format=iife`),
    not as `.mjs`. Our own code is also plain `.js`.
  - The IIFE bundle prints seven harmless `qt.qml.usedbeforedeclared`
    warnings (esbuild's export getters come before the classes). The vendor
    script moves the export block to the end of the IIFE so that the shell
    log stays clean.
- Hyprland tiles a new Quickshell window unless a rule floats it. The Omarchy
  shell's own rules use `o.window({ class = "^org.quickshell$", title = … })`.

## Approaches

1. **Vendor RxJS** (chosen by the user). Real operators and semantics, a
   one-time vendor script, and a timer shim. Risk: the engine bug above; it
   is handled by the plain-JS bundle and a spike test that runs in the shell.
2. **A small Rx core of our own.** No dependency, but it only does what we
   write. It is the fallback if approach 1 had failed.
3. **Move the logic to a Python daemon (RxPY)** with QML as a view only. It
   was not proposed further: it is a larger change and adds a process.

## Architecture

```
inputs (QML adapters)          pure core (JS)                     outputs
─────────────────────          ──────────────                     ───────
XHR replies, poll events  ─┐
MPRIS changes              │   events$ ──scan(reducer)──► state$ ──► selectors ──► view (QML property)
Roon helper lines          ├─►    ▲                                    │
MA replies, FileView       │      │                                    ▼
IPC calls, UI intents     ─┘      └──────── side-effect streams ◄── events$ + state$
                                            (HTTP, Process, files, timers, log, OSD)
```

Terms used in the code and docs:

- **Event**: a fact that happened, as `{ type, ...payload }`, for example
  `speaker/polled`, `ui/volumeSet`, `cover/loaded`, `settings/read`.
  Events have past-tense names for facts and `ui/…` or `ipc/…` for intents.
- **State change (reducer)**: `reduce(state, event) → state`. It is pure and
  synchronous, with no time and no I/O. Time comes in as event data (`at`).
- **Selector**: a pure function `state → value`. The existing `Model.js`
  rules become selectors' building blocks, and stay tested.
- **Side effect**: a function `(events$, state$, ports) → Observable<event>`.
  It is the only code that touches the outside world, and only through
  `ports`. Examples: the long-poll loop, volume write coalescing
  (`throttleTime`/`exhaustMap`), echo expiry, reconnect backoff, settings
  save (`debounceTime`), log flush, MA polling every 5 s while `massWatch`,
  the Roon helper process, the cover fetch.
- **Ports**: a plain object of functions that QML gives to the core at
  start: `http`, `run(command)`, `writeFile`, `secret`, `now`, `log`, `osd`,
  `mprisCommand`, and similar. Tests give fakes.

### Files

```
fvoska.kef-now/
├── lib/rx.js          vendored RxJS (generated; do not edit), with the timer shim
├── core/events.js     event type names and creators
├── core/reducer.js    the pure reducer; initial state
├── core/selectors.js  bar, card, settings and status views; uses Model.js
├── core/effects/*.js  one file per side-effect area (speaker, volume, mass, roon, cliamp, cover, settings, log)
├── core/store.js      wires events$, state$, effects; exposes dispatch and view$
├── Model.js           stays: pure rules, now used by selectors
├── Service.qml        ports (XHR, Process, FileView, MPRIS, IPC), the store, the Settings window
├── Panel.qml          bar icon and card: reads view, dispatches events
├── SettingsWindow.qml the Settings window content (moved from Panel.qml)
└── tools/vendor-rx.sh builds lib/rx.js from a pinned rxjs version
```

Each core file ends with the same `module.exports` guard that `Model.js`
uses, so node tests load the same files the shell loads.

### QML side

- `Service.qml` holds one `readonly property var view` that the store sets on
  each change (`distinctUntilChanged` by value per sub-view, so that unrelated
  changes do not re-render every surface). The bar and the card read only
  `kef.view.bar` and `kef.view.card`. The settings window reads
  `kef.view.settings`.
- UI controls call `kef.dispatch({ type: "ui/…" })`. They do not call
  service functions that change state.
- Local UI state that no other surface needs (a text field draft, which
  settings section is open, a hover) stays in QML.
- The playback position clock stays a UI-side `Timer`: the view gives an
  anchor (`positionMs`, `positionAt`, `playing`), and the card computes the
  current position. This keeps a one-second tick out of the store.

## The cover: one source of truth

- The `cover` side effect listens to the selector `wantedCoverUrl` (the
  playback's cover URL while there is one, `distinctUntilChanged`).
- `http(s)` URLs: one fetch with `curl` to
  `$XDG_CACHE_HOME/kef-now/covers/<hash>`, `switchMap` so that a new track
  cancels the old fetch, retry after 1, 2 and 4 s, then `cover/failed`.
  `file://` URLs (cliamp): used as they are, no download.
- State: `cover: { url, file, status: "none" | "loading" | "ready" | "failed" }`.
- The bar shows the cover when `view.bar.coverFile` is set; the selector
  sets it only when the cover is ready, the setting is on, and the playback
  is playing on a source that has a cover. The card shows `view.card.coverFile`
  from the same `cover` state. Both read one state field, so they cannot
  disagree.
- The cache keeps the newest 20 files.

## Settings window

- A Quickshell `FloatingWindow` in `Service.qml` (the service has one
  instance; the bar widget has one per monitor), title
  `KEF Now – Settings`, about 460×640, minimum 380×420.
- It holds all current settings sections (Speaker, General, Roon, Music
  Assistant, Log) with the same controls and keys (Esc closes it).
- Opening: S or a button in the card (the card closes), the IPC call
  `omarchy-shell fvoska.kef-now settings`, and the bar icon click while no
  speaker is set (instead of the card's old setup page).
- Floating by default: a new file `hypr/windows.lua` has
  `o.window({ class = "^org.quickshell$", title = "^KEF Now – Settings$" }, { float = true, center = true, size = … })`.
  The user can tile it with the usual Hyprland toggle. `install.sh` always
  adds a guarded block that loads `hypr/windows.lua`, apart from the volume
  keys block, and `uninstall.sh` removes it. CI runs `luac -p` on the file.
- If the rule is missing (for example, before `hyprctl reload`), the window
  tiles. That is acceptable.

## Behavior that changes

- Settings is no longer a page in the card.
- With no speaker set, the bar icon opens the Settings window.
- The card cover now retries (the same retry as the bar), because both use
  the shared cover state.

## Testing

- node tests for the reducer, the selectors and each side effect, with fake
  ports and RxJS's `TestScheduler` (marble tests) where timing matters
  (volume coalescing, echo TTL, backoff, retry, debounce).
- The existing `tests/model.test.js` keeps passing.
- `tests/rx-shell.qml`: a smoke test that runs the vendored `lib/rx.js` in
  `quickshell` and checks the operators the core uses, including
  `throttleTime` trailing. It runs locally (`make omarchy-test-shell`); CI
  has no Quickshell.
- A lint test fails if a core file contains `return <target> = <call>` or an
  arrow body of that shape, because of the engine bug. It is cheap insurance,
  even though plain `.js` is not affected.
- Manual check in the shell: `omarchy agent look plugin`, and the cover in
  bar and card for AirPlay, cliamp and a failed URL.

## Migration order (each step leaves the plugin working)

1. Vendor RxJS, the timer host, the shell smoke test.
2. Store skeleton with settings and log as the first side effects.
3. Speaker connection, poll, writes, echo, volume coalescing.
4. cliamp, Music Assistant, Roon and the sender choice.
5. The cover side effect; the bar and card read the shared cover.
6. The Panel reads only `view`; remove the old properties from `Service.qml`.
7. The Settings window and `hypr/windows.lua`; remove the settings page.
8. README and `docs/quirks.md` (the V4 bug) updates.

## Left to the builder

- Exact event names and the state shape beyond what is named here.
- How to split side-effect files.
- Window size details and the Hyprland rule's exact keys (check
  `helpers.lua` `o.window`).
