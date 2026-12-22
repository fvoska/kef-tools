# Omarchy plugin: event-driven core with RxJS — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the plugin's scattered QML state with one RxJS store (events → pure reducer → state → selectors → views, side effects as streams), make the cover a single shared fact, and move Settings into a floating window.

**Architecture:** `core/*.js` (CommonJS, pure JS, no QML) holds events, reducer, selectors and side effects. esbuild bundles `core/` + RxJS + a timer shim into one generated plain-JS file, `build/kef-core.js` (IIFE, global `KefCore`), which `Service.qml` imports. `Service.qml` becomes ports (XHR, Process, FileView, MPRIS, IPC) plus the store host; `Panel.qml` and `SettingsWindow.qml` only read views and dispatch events.

**Tech Stack:** Quickshell 0.3.2 / Qt 6.12.1 QML, RxJS 7.8.2, esbuild, node ≥ 22 `node:test`, RxJS `TestScheduler`.

**Spec:** `docs/superpowers/specs/2026-12-20-omarchy-rx-design.md`

**Deviations from the spec (decided while planning):**
- The spec has `lib/rx.js` vendored on its own and core files as plain QML `.js`. QML's `.import` line is not valid in node, so core files can't import Rx and `Model.js` in both. Instead: `core/` is CommonJS, and one bundle `build/kef-core.js` holds Rx, `Model.js` and `core/`. It is still a plain (non-module) JS file, so the `.mjs` engine bug does not apply.
- The spec's migration order (slice by slice in `Service.qml`) becomes: build and test the whole core in node first (the plugin is not touched and keeps working), then switch `Service.qml`, then `Panel.qml`, then the Settings window. Each commit still leaves the plugin working.

## Global Constraints

- Plugin path: `apps/omarchy/fvoska.kef-now`. All paths below are relative to it unless they start with `apps/` or `docs/`.
- RxJS pinned to `7.8.2`; esbuild `--format=iife --global-name=KefCore --target=es2017`, never `.mjs` (V4 drops `return x = f()` in ES modules).
- The shell has no `setTimeout`/`setInterval`/`globalThis`: all timers go through the injected host (`KefCore.installTimers({ start(fn, ms, repeat) → handle, stop(handle) })`). Core code never calls them directly; time operators take a `scheduler` argument.
- Reducer and selectors are pure: no `Date.now()`, no I/O. Time arrives as `at` on events, or as `now` from ports in effects.
- QML never computes product rules; it reads `barView`, `cardView`, `settingsView` and calls `kef.dispatch(event)`.
- Keep unchanged: IPC target names and functions (`kef-now`: volumeUp, volumeDown, mute, playPause, next, previous, power, setVolume, seek, reload, openLog, copyLog, logPath, status; `fvoska.kef-now`: open, close, toggle), the settings file format, `bin/kef-now`, `bin/kef-now-roon`, the log path and 2000-line limit, all timing values listed per task.
- New IPC: `omarchy-shell fvoska.kef-now settings` opens the Settings window.
- Settings window title, exact: `KEF Now – Settings` (en dash). Size 460×640, minimum 380×420.
- Cover cache: `$XDG_CACHE_HOME/kef-now/covers/` (default `~/.cache/kef-now/covers/`), newest 20 files kept; retries after 1000, 2000, 4000 ms.
- Text in docs and UI strings: ASD-STE100 style, as the existing README.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- During shell testing the plugin link `~/.config/omarchy/plugins/fvoska.kef-now` points at this worktree; Task 13 points it back at the main checkout. After any QML/bundle change: `omarchy restart shell`.

## Review Focus

1. Host changed (Settings or hand edit) while a poll or subscribe is in flight → replies from the old host are dropped, never applied. Test in Task 4.
2. `settings.json` hand-edited while a UI change's save is pending → the hand edit wins, and no save/reload loop starts. Test in Task 2.
3. Track changes while the old cover is still downloading or retrying → the old file never shows for the new track. Test in Task 9.
4. IPC `volumeUp` while connecting or in standby → answers `unavailable` at once (so `bin/kef-now` falls back to the system volume) and dispatches nothing. Test in Task 10.
5. Many events per second (Roon `seek` every second, volume drag) → views that did not change are not re-assigned to QML. Test in Task 10 (`viewsDistinct`).

## File structure

```
apps/omarchy/
├── package.json, package-lock.json   devDependencies: rxjs 7.8.2, esbuild (pinned)
└── fvoska.kef-now/
    ├── core/timers.js        timer shim (setTimeout & co. → installed host)
    ├── core/index.js         bundle entry: exports createStore, installTimers, selectors, Model
    ├── core/events.js        event type constants
    ├── core/reducer.js       initialState(), reduce(state, event); slices below
    ├── core/slices/settings.js, speaker.js, cliamp.js, mass.js, roon.js, cover.js, ui.js
    ├── core/selectors.js     derived facts + barView, cardView, settingsView, statusView, ipc guards
    ├── core/effects/settings.js, log.js, speaker.js, writes.js, cliamp.js, mass.js, roon.js, transport.js, cover.js
    ├── core/store.js         createStore(ports, { scheduler }) → { dispatch, state$, views$, getState, dispose }
    ├── build/kef-core.js     GENERATED (tools/bundle.mjs); committed; do not edit
    ├── tools/bundle.mjs      esbuild + moves the export block to the end of the IIFE + appends module.exports guard
    ├── tests/core/*.test.js  node tests per slice/effect; tests/helpers/ports.js (fake ports)
    ├── tests/lint.test.js    bans `return <x> = …call…` and arrow bodies of that shape in core/
    ├── tests/rx-shell.qml + tests/rx-shell.sh   runs build/kef-core.js in quickshell
    ├── Service.qml           ports + store host + IPC + Settings window instance
    ├── Panel.qml             bar icon + card (player only)
    ├── SettingsWindow.qml    FloatingWindow with the settings sections
    └── hypr/windows.lua      float rule for the Settings window
```

## Shared interfaces (used by every task)

**Event:** `{ type: string, ...payload }`. Type names are constants in `core/events.js` (`E.SETTINGS_READ === "settings/read"` and so on). Facts are past tense (`speaker/polled`); intents are `ui/…` (from the card, window or IPC).

**State** (`initialState()`; slices own their key):

```
settings: { loaded:false, host:"", volumeStep:2, limitMin:-1, limitMax:-1, cliamp:true, barCover:true,
            mass:{ url:"", player:"" }, roon:{ enabled:false, address:"", zone:"" } }
speaker:  { connection:"idle", detail:"", generation:0, queueId:"", backoff:1, volume:0, maxVolume:100, muted:false,
            source:"unknown", medium:"unknown", status:"", nowPlaying:Model.emptyNowPlaying(), loadedNowPlaying:false,
            playTime:{ ms:0, at:0 }, deviceName:"", lastError:"", switchingSource:false, echoes:{} }
cliamp:   { present:false, bus:"", state:"", title:"", artist:"", album:"", artUrl:"", lengthMs:0,
            canPrevious:false, canNext:false, canToggle:false, canSeek:false, positionSupported:false, station:"" }
mass:     { token:"", tokenLoaded:false, status:"", playerName:"", players:[], player:null }
roon:     { status:"off", detail:"", core:"", zones:[], position:{ sec:0, at:0 } }
sender:   { held:"" }
cover:    { url:"", file:"", status:"none", attempt:0 }     // status: none|loading|ready|failed
ui:       { settingsOpen:false }
```

**Ports** (QML gives the real ones; `tests/helpers/ports.js` gives fakes that record calls and return Subjects the test controls):

```
now() → number
http({ method, url, headers, body, timeoutMs }) → Observable<{ ok, status, json, text, dateMs }>   // unsubscribe aborts
run(argv: string[], { env, stdin }) → Observable<{ code, stdout }>
saveSettings(text) → Observable<boolean>          // mkdir + atomic write
saveLog(text) → Observable<boolean>
roon: { start(argv), stop(), write(line) }        // its stdout/exit come back as events
cliamp: { command(name, arg) }                    // togglePlaying|next|previous|setPosition(seconds)
osd(payload), launch(argv), warn(text)
paths: { config, state, cache, roonHelper, logPath }
```

**Effect:** `(event$, state$, ports, scheduler) → Observable<Event>`; `state$` is the store's state stream (a `BehaviorSubject`-backed observable; effects use `withLatestFrom(state$)` or `state$.pipe(map(selector), distinctUntilChanged())`).

---

### Task 1: Toolchain — bundle, timer shim, shell smoke test

**Files:**
- Create: `apps/omarchy/package.json`, `apps/omarchy/package-lock.json`, `core/timers.js`, `core/index.js` (exports `installTimers` and `Model` only for now), `tools/bundle.mjs`, `build/kef-core.js`, `tests/lint.test.js`, `tests/rx-shell.qml`, `tests/rx-shell.sh`
- Modify: `Makefile`, `.github/workflows/omarchy.yml`, `.gitignore` (`apps/omarchy/node_modules/`)

**Interfaces:**
- Produces: global `KefCore` with `installTimers(host)`, `Model`; later tasks add `createStore`, `selectors`. In node: `require("../build/kef-core.js")` returns the same object. Make targets: `omarchy-bundle`, `omarchy-test` (now also runs `node --test tests/`), `omarchy-test-shell`.

- [ ] **Step 1: Write `tests/rx-shell.qml` + `tests/rx-shell.sh`** — a `ShellRoot` that imports `../build/kef-core.js`, installs a `Timer`-component host, and prints `PASS`/`FAIL <name>` per check, then `Qt.quit()` after 600 ms. Checks (expected values from the spike): `scan` over 1,2,2,3 via `map(x*2)`+`distinctUntilChanged` gives 2,6,12; `debounceTime(30)` of 7,8 gives 8; `throttleTime(100,{leading,trailing})` of 9,10 gives 9 then 10 at ≥ 90 ms; `timer(20)` unsubscribed never fires; `interval(40).take(3)` gives 0,1,2; `switchMap` cancels. The script runs `timeout 10 quickshell -p tests/rx-shell.qml`, prints the PASS/FAIL lines, exits 1 on any FAIL or on fewer than 6 PASS.
- [ ] **Step 2: Run it** — `make omarchy-test-shell`. Expected: fails (no bundle).
- [ ] **Step 3: Implement** `core/timers.js` (exports `setTimeout, setInterval, clearTimeout, clearInterval, installTimers`; throws `"KefCore timers: installTimers() not called"` when no host), `core/index.js`, and `tools/bundle.mjs`: esbuild with `--inject:core/timers.js`, then move the `__export(…)` call block to just before the IIFE's `return`, so the shell prints no `qt.qml.usedbeforedeclared`, then append `if (typeof module !== "undefined") module.exports = KefCore;`. Header comment in the output: `// GENERATED by tools/bundle.mjs — do not edit.`
- [ ] **Step 4: Run** `make omarchy-bundle && make omarchy-test-shell`. Expected: 6 PASS, and `quickshell` output has no `usedbeforedeclared`.
- [ ] **Step 5: `tests/lint.test.js`** — uses `acorn` (devDependency) over every `core/**/*.js`; fails with file:line for a `ReturnStatement` whose argument is an `AssignmentExpression`, or an arrow whose expression body is one. Test fixture: a string with `function f(){ var x; return x = g() }` must be reported.
- [ ] **Step 6: CI** — in `omarchy.yml`: `npm ci` in `apps/omarchy`, then `make omarchy-test`, then `make omarchy-bundle && git diff --exit-code -- apps/omarchy/fvoska.kef-now/build/` ("bundle is stale: run make omarchy-bundle"). Add `apps/omarchy/package*.json` to the path filters.
- [ ] **Step 7: Run** `make omarchy-test`. Expected: existing model tests + lint pass.
- [ ] **Step 8: Commit** `build(omarchy): bundle RxJS with a Qt timer shim; shell smoke test`

### Task 2: Store skeleton and the settings slice

**Files:**
- Create: `core/events.js`, `core/reducer.js`, `core/slices/settings.js`, `core/slices/ui.js`, `core/store.js`, `core/effects/settings.js`, `tests/helpers/ports.js`, `tests/core/settings.test.js`, `tests/core/store.test.js`
- Modify: `core/index.js` (export `createStore`, `E`, `reduce`, `initialState`)

**Interfaces:**
- Produces: `createStore(ports, { scheduler }) → { dispatch(event), state$, views$, getState(), dispose() }`. `dispatch` is synchronous: `getState()` right after it reflects the event. Effects' output events are dispatched back in order.
- Events: `settings/read {text}`, `settings/missing`, `ui/settingsChanged {patch}`, `settings/saved {ok}`, `ui/settingsOpen`, `ui/settingsClose`.

- [ ] **Step 1: Failing tests** (`settings.test.js`):
  - `settings/read` with the README example `{"host":"192.168.1.22","volumeStep":2,"limitMin":-1,"limitMax":-1,"cliamp":true,"barCover":true}` → `settings` equals it with `loaded:true`, mass/roon defaults.
  - Same rules as today's `applySettings`: invalid host → `""`; `volumeStep` through `Model.clampStep`; negative/non-number limits → -1; `cliamp`/`barCover` default true unless `false`; MA url trimmed, trailing `/` removed, kept only if `Model.isMassUrl`; roon address only if `Model.isRoonAddress`; zone/player sliced to 200.
  - Invalid JSON → defaults with `loaded:true`.
  - `ui/settingsChanged {patch:{host:"bad host!"}}` → host unchanged (the UI validates before dispatch; the reducer rejects anyway).
  - Effect: after `ui/settingsChanged`, `ports.saveSettings` called once 200 ms later (TestScheduler, `debounceTime(200)`), with JSON of the same shape as today's `mkdirProc` writer, pretty-printed with 2 spaces and a final newline.
  - `settings/missing` → defaults, `loaded:true`, and one save of the defaults.
  - Review Focus 2: `ui/settingsChanged` at t=0, `settings/read` (hand edit, different host) at t=100 → no save happens (the read cancels the pending save), and state has the hand-edited host.
- [ ] **Step 2: Run** `node --test tests/core/` — FAIL (modules missing).
- [ ] **Step 3: Implement.** `store.js`: an `event$` `Subject`; `state$` = `BehaviorSubject(initialState())`, updated synchronously in `dispatch` with `reduce`; effects are merged after the state update and subscribed once; effects get `scheduler || asyncScheduler`. The settings effect: `ui/settingsChanged` and `settings/missing` → `debounceTime(200)` → `takeUntil`-style cancel on `settings/read` (use `switchMap` over the merge of both, where a `settings/read` maps to `EMPTY`) → `ports.saveSettings(json)` → `settings/saved`.
- [ ] **Step 4: Run** `node --test tests/core/` — PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): store, settings slice and save effect`

### Task 3: Log effect

**Files:** Create `core/effects/log.js`, `core/describe.js`, `tests/core/log.test.js`.

**Interfaces:**
- Consumes: store from Task 2; `ports.saveLog`, `ports.launch`, `ports.run`, `ports.warn`, `ports.now`.
- Produces: `describe(prev, next, event) → [{ level, text }]` (pure; the log lines one event causes); events `log/loaded {text}` (dispatched by QML when the old log file is read), `log/line {level, text}` (any code may dispatch it), `ui/openLog`, `ui/copyLog`, `log/saved {ok}`.

- [ ] **Step 1: Failing tests:**
  - Line format matches today's: `YYYY-MM-DD HH:MM:SS.mmm ` + level padded to 5 + ` ` + text; newlines flattened; text cut at 600.
  - `describe` gives today's lines on: connection change (`connection: reconnecting (HTTP 500)`), input change (`input: usb`), status change, mute change, track change (`now playing: playing · AirPlay · Title · Artist`, only when that string changes), settings read (`settings: step 2, limits -1..-1, cliamp on, bar cover on`), `lastError` set (`error`, `shown in the card: …`). The origin (`showing: cliamp` / `showing: the speaker`) and cliamp state (`cliamp: gone`) lines are added to `describe` in Task 6, the `sender: (none)` line in Task 8, each with a test there.
  - Buffer keeps the newest 2000 lines; `log/loaded` puts old lines first (startLog), and lines logged before it are kept after them.
  - Flush: `ports.saveLog` 1000 ms after the last line (debounce), not before `log/loaded`.
  - `ui/openLog` → saves now, then `ports.launch(["omarchy","launch","editor", paths.logPath])`; `ui/copyLog` → saves, then `ports.run(["sh","-c","wl-copy < \"$1\"","kef-now", logPath])`; a non-zero code logs `wl-copy failed (exit N)` as warn.
  - `warn`/`error` lines also go to `ports.warn("kef-now: " + text)`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** The effect pairs each state transition (`state$` `pairwise` alongside the event) with `describe`. The log buffer lives in the effect (`scan`), not in the store state. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): log as a side effect of events`

### Task 4: Speaker connection — subscribe, poll, backoff, apply, echoes

**Files:** Create `core/slices/speaker.js`, `core/effects/speaker.js`, `tests/core/speaker.test.js`. The tests read the speaker fixtures in `apps/macos/Tests/KefKitTests/Fixtures/` (see `tests/model.test.js`).

**Interfaces:**
- Produces events: `speaker/connecting {generation}`, `speaker/subscribed {generation, queueId}`, `speaker/lost {generation, reason}`, `speaker/polled {generation, items:[{path,value}], at}`, `speaker/read {generation, path, value, at}`, `speaker/readFailed {path, status, text}`.
- Produces selectors (in `core/selectors.js`): `connected`, `standby`, `acceptsVolumeWrites`, `isPhysicalInput`, `playing`.

- [ ] **Step 1: Failing tests:**
  - Host set → `speaker/connecting`, POST `http://<host>:80/api/event/modifyQueue` with `{subscribe: Model.subscribedPaths.map(p => ({path:p, type:"itemWithValue"})), unsubscribe: []}`, timeout 15000.
  - String reply → `subscribed`, connection `connected`, a GET `getData?path=…&roles=value` for every subscribed path, then a long poll `pollQueue?queueId=…&timeout=10`; each poll reply applies at most 200 items and starts the next poll.
  - Failure → `speaker/lost`, connection `reconnecting`, retries after 1, 2, 4, 8, 15, 15 s (TestScheduler), backoff back to 1 after a subscribe succeeds.
  - Apply rules = today's `apply()`: volume `i32_` rounded; mute `bool_`; maximumVolume only when > 0; source sliced to 40; status sliced to 40 or `""`; deviceName to 80; playerData via `Model.parseNowPlaying` and `loadedNowPlaying:true`; playTime sets `{ms, at}` from the event's `at`; networkInfo via `Model.networkMedium`. Use the AirPlay fixture for playerData.
  - Echoes: state `echoes[path]` entries `{value, at}`; a polled value equal (`Model.sameValue`) to an entry younger than 2000 ms (by event `at`) is dropped once and removes that entry; older entries are ignored and removed.
  - Review Focus 1: host A subscribed and polling; `ui/settingsChanged {host: B}`; then A's poll reply arrives → not applied (generation mismatch in the reducer, and `switchMap` on host cancels A's requests: the fake `http` sees an unsubscribe).
  - Host `""` → connection `idle`, no requests.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** The effect `switchMap`s on `settings.host` (distinct); inside, a recursive `defer`-based loop (`subscribe → expand(poll)`) with `catchError` → `speaker/lost` → `timer(backoff*1000, scheduler)` → retry. The generation is incremented by the reducer on `speaker/connecting`. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): speaker connection and event queue as streams`

### Task 5: Writes — volume, mute, power, inputs

**Files:** Create `core/effects/writes.js`, `tests/core/writes.test.js`; modify `core/slices/speaker.js`.

**Interfaces:**
- Consumes: `ui/volumeSet {value}`, `ui/volumeStep {direction}`, `ui/muteToggle`, `ui/power`, `ui/sourceSelect {raw}`.
- Produces events: `speaker/writeSent {path, value, trackEcho, at}`, `speaker/writeDone {path, roles, value, trackEcho, ok, status, text}`, `speaker/sourceCooldownEnded`, `osd/shown`.
- Produces: `ports.osd(payload)` with today's `showOsd` payloads; selectors `limitRange`, `limitsActive`, `availableSources`, `ledColor`.

- [ ] **Step 1: Failing tests:**
  - `ui/volumeSet {value: 140}` with maxVolume 100 → state volume 100 at once (optimistic), POST `setData` `{path:"player:volume", roles:"value", value:{type:"i32_",i32_:100}}`.
  - Coalescing: volumeSet 10, 11, 12, 13 within 50 ms while the first write is in flight → exactly two writes (10, then 13 after the first reply + 100 ms gap); `exhaustMap`/`throttle` combination, newest value wins.
  - A failed volume write → GET `player:volume` and state takes the read value; `lastError` = `Write to player:volume failed (HTTP 500)`; echo for it discarded.
  - `ui/volumeStep {direction:"up"}` uses `Model.stepVolume(volume, dir, volumeStep, maxVolume, limitMin|null, limitMax|null)` and calls `ports.osd`; when `!acceptsVolumeWrites` nothing happens.
  - Mute toggle (no sender): optimistic flip, write `bool_`, revert on failure; no write while `muteHeldBySource`.
  - Power: standby → write `settings:/kef/host/speakerStatus` `powerOn` (no echo tracking); else write source `standby`.
  - `ui/sourceSelect "usb"` → write; on success `switchingSource:true`, false again 2000 ms later; a second select during the cooldown, an unselectable source, or the current source while not standby → nothing.
  - Writes while not connected → no request, log line `write skipped, not connected: …` (warn).
- [ ] **Step 2–4:** FAIL → implement → PASS. Mute routing to Roon/MA is in Task 8; here `ui/muteToggle` only handles the speaker case, and Task 8 adds the routing in front of it.
- [ ] **Step 5: Commit** `feat(omarchy-core): speaker writes, volume coalescing, inputs and power`

### Task 6: cliamp

**Files:** Create `core/slices/cliamp.js`, `core/effects/cliamp.js`, `tests/core/cliamp.test.js`.

**Interfaces:**
- Consumes: `cliamp/changed {snapshot}`, where QML builds `snapshot` from the best cliamp MPRIS player (rank playing > paused > other, `Model.isCliampBusName`): `{ present, bus, state:"playing"|"paused"|"stopped"|"", title, artist, album (each sliced to 300), artUrl: Model.safeArtUrl(...), lengthMs (0 unless lengthSupported), canPrevious, canNext, canToggle, canSeek (canSeek && lengthSupported), positionSupported }`.
- Produces: event `cliamp/station {name}`; selectors `origin` (`Model.resolvePlayback(settings.cliamp, standby, source, nowPlaying, {present, state, title})`) and `fromCliamp` (`origin === "cliamp" && cliamp.present`).

- [ ] **Step 1: Failing tests:** `origin`/`fromCliamp` on the USB fixture with cliamp playing → `cliamp`; on AirPlay → `kef`; cliamp disabled → `kef`. Station effect: when `fromCliamp` turns true or the cliamp title changes while true → `ports.run(["cliamp","status","--json"])`, and `Model.cliampStation(stdout up to 64 KiB)` becomes `cliamp/station`; `fromCliamp` false → station `""` with no run. A second trigger while a run is in flight does not start another (`exhaustMap`).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): cliamp as a snapshot slice; station lookup effect`

### Task 7: Music Assistant and Roon

**Files:** Create `core/slices/mass.js`, `core/slices/roon.js`, `core/effects/mass.js`, `core/effects/roon.js`, `tests/core/mass.test.js`, `tests/core/roon.test.js`.

**Interfaces:**
- Mass events: `mass/tokenLoaded {token}`, `ui/massTokenSet {token}`, `mass/keyringFailed`, `mass/checking`, `mass/found {players, player, queue, serverMs, at}`, `mass/failed {status}`, `ui/massCheck`.
- Mass effect exposes `massRequest(ports, state, command, args) → Observable<reply>` (POST `<url>/api`, `Authorization: Bearer <token>`, timeout 5000, 4 MiB limit) and `massFind(...)` (players/all, then `player_queues/get_active_queue` for the picked player) for Task 8.
- Roon events: `roon/line {event}` (QML parses JSON lines up to 2 MiB and dispatches the object), `roon/exited {code}`, `roon/result {id, ok, status}`, `roon/timeout {id}`.
- Roon effect exposes `roonSend(cmd) → Observable<{ok, status}>` (id counter, writes `JSON.stringify(cmd)+"\n"`, resolves on the matching `roon/result`, else `{ok:false,status:"no answer"}` after 4000 ms; `{ok:false,status:"helper not running"}` when not running) for Task 8.
- Selectors: `massConfigured`, `massWatch`, `roonReady`, `roonZone`.

- [ ] **Step 1: Failing tests (mass):** keyring start-up = today's `loadMassToken`/`migrateMassToken` (lookup via `ports.run(["secret-tool","lookup","service",<svc>,"key","music-assistant-token"])`, exit 0/1 = ok; empty → read the legacy file through `ports.run(["cat", path])`, store it with the `sh -c printf … | secret-tool store` command and `KEF_NOW_SECRET` in env, never in argv, then `rm -f -- path`); status values `checking|ok|noPlayer|chosenGone|auth|haToken|unreachable|keyring` with today's rules; polling every 5000 ms while `massWatch`, 400 ms after a track change while `massWatch`, 2500 ms after a seek; only the newest `massFind` reply sets status (`switchMap`).
- [ ] **Step 2 (roon):** helper started with `["python3","-I", paths.roonHelper]` (+ `["--address", a]` when set) only while `settings.loaded && roon.enabled`; stopped and status `off` when switched off; restarted 3000 ms after an exit while wanted, status `failed`, detail `helper exited (N)`; an address change restarts it; line events `searching|connecting|awaitingApproval|registered|zones|seek|disconnected|result|log` update the slice as today's `roonEvent` (zones max 100, `seek` only for the current zone, position `{sec, at}`).
- [ ] **Step 3–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): Music Assistant and Roon as slices and effects`

### Task 8: Sender choice, transport routing, seek, mute routing

**Files:** Create `core/effects/transport.js`, `tests/core/transport.test.js`; modify `core/selectors.js`, `core/effects/writes.js`.

**Interfaces:**
- Consumes: `ui/playPause`, `ui/next`, `ui/previous`, `ui/seek {ms}`, `ui/muteToggle`; `massFind`, `massRequest`, `roonSend` from Task 7.
- Produces selectors: `sender` (`Model.nowPlayingSender(source, np, roonZone ? {state, title} : null, massConfigured ? mass.player : null, sender.held)`), `senderTrack`, `senderTiming`, `senderSeekable`, `transport`, `ownsMediaKeys`, `playback` (the same shape as today's `playback` property, without live MPRIS objects), `muteHeldBySource`. Events: `sender/held {sender}` (when `speakerPlaying` and the sender changes), `roon/positionSet {sec, at}`, `mass/positionSet {ms, at}`.

- [ ] **Step 1: Failing tests:** cliamp first (`ports.cliamp.command("togglePlaying"|"next"|"previous")` when its `can…` flag is true); else `senderTakesTransport` → refresh MA first when configured, then route to Roon (`{cmd:"control", zone, control: Model.roonControl(c)}`) or MA (queue `player_queues/<c>` `{queue_id}` when the player has a queue, else `players/cmd/<c>` `{player_id}`), any failure → speaker fallback; speaker fallback = `Model.transport` + `player:player/control` `activate` with `Model.playPauseCommand`. Seek: clamp to `[0, durationMs]`, only when `playback.canSeek`; cliamp → `command("setPosition", s)`; Roon → `{cmd:"seek", zone, seconds}` + optimistic position; MA → `players/cmd/seek {player_id, position}` + optimistic `elapsedMs` + MA refresh 2500 ms later. Mute: Roon `{cmd:"mute", zone, muted}`; MA `players/cmd/volume_mute {player_id, muted}`; optimistic, revert on failure; else Task 5's speaker path. The sender is held through pause (test: playing with MA → paused, MA reports idle → `sender` stays `mass`).
- [ ] **Step 2–4:** FAIL → implement → PASS. Port the matching cases from `tests/model.test.js` that test `nowPlayingSender`/`senderTrack` as selector tests on full state.
- [ ] **Step 5: Commit** `feat(omarchy-core): sender choice and transport routing as effects`

### Task 9: The cover, once

**Files:** Create `core/slices/cover.js`, `core/effects/cover.js`, `tests/core/cover.test.js`.

**Interfaces:**
- Selector `wantedCoverUrl(state)`: `playback.coverUrl` when there is playback that is not the input tile, else `""`.
- Events: `cover/loading {url}`, `cover/loaded {url, file}`, `cover/failed {url, attempt}`, `cover/cleared`.
- `cover.file` is what bar and card show (`file://…` for downloads; the URL itself for `file://` inputs).

- [ ] **Step 1: Failing tests:**
  - `http(s)` URL → `cover/loading`, then `ports.run(["curl","-fsSL","--max-time","10","--max-filesize","8388608","-o", <tmp>, "--", url])` then `mv` to `<cache>/covers/<hash>` (hash: a 32-bit FNV-1a of the URL in hex plus the extension from the URL path, or `.img`) → `cover/loaded`. If the file already exists (a `test -s` run), no download.
  - Failure → retries after 1000, 2000, 4000 ms (`cover/failed` with attempt 1..3 on the way, status stays `loading`), then `cover/failed` with `status:"failed"` and a warn log `bar cover, try 4 of 4 failed; giving up until the cover changes`.
  - `file://` URL → `cover/loaded` at once with `file === url`, no run.
  - Review Focus 3: URL A downloading, URL B wanted → A's run is unsubscribed, a late `loaded` for A (url ≠ wanted) is ignored by the reducer, state ends with B's file.
  - `""` wanted → `cover/cleared` (status `none`, file `""`).
  - After each successful download the cache dir keeps the newest 20 files (`sh -c 'ls -1t "$1" | tail -n +21 | …'` with the dir as argument; no user text in the script).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): fetch the cover once into a cache for every surface`

### Task 10: Views

**Files:** Modify `core/selectors.js`, `core/store.js`; create `tests/core/views.test.js`.

**Interfaces:**
- `barView(state)`: `{ live, standby, coverFile, dim }` — `coverFile` set only when `settings.barCover && connected && !standby && playback.playing && !showsInputTile && cover.status === "ready"`, else `""`.
- `cardView(state)`: everything `Panel.qml`'s player page reads today (`grep -o "kef\.[A-Za-z]*" Panel.qml` is the checklist; the settings-only ones go to `settingsView`): headline key + args, source line parts, status text key, `playback` (title, artist, album, durationMs, playing, transport, canSeek, positionFromSender, origin), `coverFile` from the same `cover` state, `clock: { kind: "speaker"|"sender"|"cliamp", ms, at }`, volume, maxVolume, muted, muteHeld, limitRange, limitsActive, sources (`{raw, active, held}`), ledColor, power, lastError, pausable, showsInputTile, setupNeeded.
- `settingsView(state)`: open (`ui.settingsOpen`), host, deviceName, volumeStep, limits, cliamp, barCover, mass (url, tokenSet: bool — never the token itself, status, playerName, players, player), roon (enabled, address, zone, status, detail, core, zones, zoneOptions), logPath.
- `statusView(state)`: today's IPC `status` JSON, same keys and values.
- `ipc`: `canStepVolume`, `canMute`, `ownsMediaKeys`, `canPower`, `canSeek`.
- `store.views$` emits `{ bar, card, settings, status }`, where each sub-view keeps its previous object identity when deep-equal (JSON compare) to the last one.

- [ ] **Step 1: Failing tests:** bar and card cover agree for: cover ready + playing; cover loading (both `""` for the bar; the card shows the placeholder); cover failed; barCover setting off (bar `""`, card still shows). Review Focus 4: `ipc.canStepVolume` is false while `connecting` and in standby. Review Focus 5 (`viewsDistinct`): 10 `roon/line seek` events for a zone that is not the current one → `views$` emits no new `card` object. `statusView` matches a hand-written expected object for the AirPlay fixture state.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(omarchy-core): bar, card, settings and status views`

### Task 11: Service.qml on the store

**Files:** Modify `Service.qml` (rewrite), `build/kef-core.js` (regenerate); `Panel.qml` unchanged in this task.

**Interfaces:**
- Consumes: `KefCore.createStore`, `KefCore.installTimers`, views from Task 10.
- Produces for QML: `readonly property var barView`, `cardView`, `settingsView`; `function dispatch(event)`; `function cliampPositionMs()` (reads MPRIS, for the card clock); compatibility properties that `Panel.qml` still reads, each a one-line binding to a view field (`readonly property bool connected: cardView.live` …), marked `// compat: removed in Task 12`.
- Ports, implemented in QML: `http` over `XMLHttpRequest` (512 KiB limit for the speaker, 4 MiB for MA as today; `Date` header → `dateMs`), `run` over a `Process` component (as `secretProcess`: collects stdout, env, `stdinEnabled` for stdin), `saveSettings`/`saveLog` over `FileView.setText` after `mkdir -p`, Roon over the existing `Process` + `SplitParser`, cliamp over the MPRIS player object, `osd` over `Quickshell.execDetached(["omarchy-shell","-q","osd","show", json])`.

- [ ] **Step 1:** Point the plugin link at the worktree: `ln -sfn "$PWD" ~/.config/omarchy/plugins/fvoska.kef-now` (from the plugin folder), then `omarchy restart shell`.
- [ ] **Step 2:** Rewrite `Service.qml`: ports, store, `FileView` for settings (`settings/read` / `settings/missing`) and the log (`log/loaded`), MPRIS snapshot binding → `cliamp/changed` on change, Roon stdout → `roon/line`, `ShellIpc` target `kef-now` answering from `ipc` selectors on `store.getState()` and then dispatching; `status()` returns `JSON.stringify(statusView)`. The service never computes a rule; it only maps.
- [ ] **Step 3: Verify in the shell:** `omarchy-shell kef-now status` returns the same keys as before the change (compare with a capture from main taken before Step 1); `omarchy agent look plugin apps/omarchy/fvoska.kef-now`; the card works for volume drag, mute, input switch, power; `kef-now up` in standby falls back to the system volume; the log file gets the same kinds of lines. `journalctl --user -u omarchy-shell -n 100` (or the shell log) has no QML errors.
- [ ] **Step 4: Run** `make omarchy-test && make omarchy-test-shell` — PASS.
- [ ] **Step 5: Commit** `refactor(omarchy): the service hosts the store; QML only maps ports and IPC`

### Task 12: Panel reads views; the Settings window

**Files:** Modify `Panel.qml` (player only; remove the settings page and the bar's own cover retry), `Service.qml` (remove compat properties; add the window), `i18n/en.json` (`settings.title`, `card.openSettings`); create `SettingsWindow.qml`, `hypr/windows.lua`; modify `scripts/hypr-block.sh`, `scripts/install.sh`, `scripts/uninstall.sh`, `.github/workflows/omarchy.yml` (`luac5.4 -p` also on `hypr/windows.lua`), `manifest.json` only if the shell needs the new file listed (check `omarchy plugin validate`).

**Interfaces:**
- Consumes: `barView`, `cardView`, `settingsView`, `dispatch`; events `ui/settingsOpen`, `ui/settingsClose`.
- `SettingsWindow.qml`: root `FloatingWindow`, `title: "KEF Now – Settings"`, `implicitWidth: 460`, `implicitHeight: 640`, `minimumSize: Qt.size(380, 420)`, `visible: kef.settingsView.open`; closing it by the compositor dispatches `ui/settingsClose` (as the dev gallery's `onVisibleChanged`). Contains today's Speaker, General, Roon, Music Assistant and Log sections and their keys; Esc dispatches `ui/settingsClose`. Local drafts (text fields, open sections, discovery results, "saved"/"copied" flashes) stay local QML state. Discovery (`avahi-browse`) stays a local `Process` in the window, as today.
- `hypr/windows.lua`: `o.window({ class = "^org.quickshell$", title = "^KEF Now – Settings$" }, { float = true, center = true, size = "460 640" })` — check the accepted keys in `/usr/share/omarchy/default/hypr/helpers.lua` (`o.window`) before writing.
- `hypr-block.sh`: a second guarded block, markers `-- >>> kef-now windows` / `-- <<< kef-now windows`, loading `hypr/windows.lua` with the same `loadfile` guard; `install.sh` always adds it (separate from the volume keys answer); `uninstall.sh` removes it and runs `hyprctl configerrors`.
- Card: S key and a settings button dispatch `ui/settingsOpen` and close the card. Bar click with `cardView.setupNeeded` dispatches `ui/settingsOpen` instead of opening the card. IPC target `fvoska.kef-now` gets `settings()`.

- [ ] **Step 1:** Write `Panel.qml` against the views only. Check: `grep -nE "kef\.(?!dispatch|cardView|barView|cliampPositionMs)" Panel.qml` (use `grep -P`) prints nothing. The bar `SizedImage` and the card `SizedImage` both use `…View.coverFile`.
- [ ] **Step 2:** `SettingsWindow.qml`, created once in `Service.qml`. `hypr/windows.lua`, install/uninstall changes; run `scripts/install.sh --no-volume-keys` and check that the windows block is in `~/.config/hypr/bindings.lua`; `hyprctl reload`; `hyprctl configerrors` is empty.
- [ ] **Step 3: Verify in the shell:** S in the card opens a floating, centered window titled `KEF Now – Settings` (`hyprctl clients -j | jq '.[] | select(.title=="KEF Now – Settings") | .floating'` → `true`); the Hyprland float toggle tiles it; Esc closes it; `omarchy-shell fvoska.kef-now settings` opens it; with `host` removed from settings.json the bar click opens the window. Cover: play AirPlay with a cover → bar and card show it; break the cover URL (stop the network for a moment, or use the fake cliamp with a bad `http://` art URL) → both show none, and both show the cover after a retry succeeds. `omarchy agent look plugin apps/omarchy/fvoska.kef-now`.
- [ ] **Step 4: Run** `make omarchy-test && make omarchy-test-shell && shellcheck -S warning apps/omarchy/scripts/*.sh`.
- [ ] **Step 5: Commit** `feat(omarchy): Settings in a floating window; the card and bar read views`

### Task 13: Docs and clean-up

**Files:** Modify `apps/omarchy/README.md` (Layout, Settings window, the float rule block, the architecture: events/reducer/selectors/effects/ports, `make omarchy-bundle`, cover cache), `docs/quirks.md` (new entry: "Qt V4 drops `return x = f()` in ES modules", with the verified trigger shapes from the spec and "cause inside V4 not known"), `.claude/` nothing.

- [ ] **Step 1:** Update the docs. Remove README text that is no longer true (Settings as a card page, "S: Settings (speaker, volume step)" now opens the window, the bar cover retry description moves to the cover section).
- [ ] **Step 2:** Point the plugin link back: `ln -sfn /home/fvoska/Projects/kef-tools/apps/omarchy/fvoska.kef-now ~/.config/omarchy/plugins/fvoska.kef-now` and `omarchy restart shell` — only after the user has seen the result, or tell them it still points at the worktree.
- [ ] **Step 3: Run** the full check: `make omarchy-test && make omarchy-test-shell && make omarchy-bundle && git diff --exit-code -- apps/omarchy/fvoska.kef-now/build/`.
- [ ] **Step 4: Commit** `docs(omarchy): event-driven core, Settings window, V4 quirk`
