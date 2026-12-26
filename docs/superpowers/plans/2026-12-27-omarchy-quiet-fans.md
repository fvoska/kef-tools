# Quiet fans during calibration: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** the fans the user chose stop or slow down while a calibration runs, and come back afterwards.

**Architecture:** one Python file, `bin/kef-now-fans`. Run as the user it lists the fans and holds a pipe to a root copy of itself, started with `pkexec`; when that pipe closes, for
whatever reason, the root copy restores the fans. The core starts it between "ready" and "level" of a run and drops it at the end; a small effect then asks how the restore went.

**Spec:** `docs/superpowers/specs/2026-12-27-omarchy-quiet-fans-design.md`

## Global constraints

- Off by default; every fan starts as "Do not change"; connectors at 0 RPM are not offered and are refused.
- 80 °C, 30 minutes, three tries to restore, 100% for a fan that does not turn.
- Only board chips of the `nct6775` driver (names `nct6…`): graphics cards have the same kind of files.
- The notice, word for word: "Automatic fan control may not always come back correctly after a calibration. To be sure, shut down the computer and turn it on again."
- A calibration never fails because of the fans. `core/` has no `return x = f()`; `build/kef-core.js` is rebuilt.

## Review focus

- The plugin is killed during a run: the pipe closes and the fans come back (task 1).
- The root helper itself is killed: its second process restores (task 1).
- Stop is pressed while the fans still slow down: released, and the result is asked for (task 2).
- A second calibration starts while the first still restores: the helper waits for its lock (task 1).
- settings.json edited by hand with nonsense for a fan: that fan is not changed (task 2).

## Task 1: the helper, and its installer

Files: `bin/kef-now-fans`, `tests/test_fans.py`, `apps/omarchy/scripts/fans.sh`, `apps/omarchy/scripts/kef-now-fans.policy`, `Makefile`.

- `kef-now-fans list` → `{"ok":true,"helper":"ok|missing|old","fans":[{"id":"nct6797:2","connector":2,"rpm":1264}]}`
- `kef-now-fans quiet ID=PERCENT…` (user) → the root copy's lines: `{"held":[ids],"left":[ids]}`, `{"ready":true}`, `{"early":"hot|time"}`, or `{"error":"missing|refused|none|noTemperature|hot"}`
- `kef-now-fans result` → waits for the restore: `{"ok":bool,"slow":[ids],"full":[ids],"early":""}`
- [ ] Tests against a pretend board: list, refusals, hold and restore, second try, a fan that stays at 0, hot, time, killed helper. Then the code, then the installer.

## Task 2: the core

Files: `core/slices/fans.js`, `core/effects/fans.js`, `core/slices/settings.js`, `core/effects/tune.js`, `core/events.js`, `core/reducer.js`, `core/store.js`, `core/selectors.js`,
`core/tune/view.js`, `tests/core/fans.test.js`.

- `settings.fans = { quiet: false, chosen: { ID: { name, mode: "keep"|"min"|"off", percent } } }`
- `effects/fans.js` gives `wanted(settings) → [ID=PERCENT]`, `hold(c, ports, scheduler, args) → events, completes when ready`, `release(c) → events`, `fansEffect`.
- Events `FANS_LISTED`, `FANS_HELD`, `FANS_PROBLEM`, `FANS_RELEASED`, `FANS_RESTORED`.
- [ ] Tests: no fans chosen starts nothing; held before the first sweep and released at the end, on stop, and on failure; a missing helper does not stop the run; what the views say.

## Task 3: the windows and the docs

Files: `SettingsWindow.qml`, `EqWindow.qml`, `Service.qml` (path), `i18n/en.json`, `README.md`, `build/kef-core.js`, `tests/qml`.

- [ ] A "Quiet fans" section with the switch, the notice, and a row per fan; the notice under a calibration's result. `make omarchy-test`, `make omarchy-test-window`.

## Task 4: on the real PC, with the owner

- [ ] Install, one calibration, one stopped halfway, one with the plugin killed.
