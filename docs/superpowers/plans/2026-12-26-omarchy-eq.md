# KEF Now EQ window and room tuning: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

> **Done, and overtaken.** The subwoofer, live sweeps, the command line, the filter warning and sweeping both speakers together were added while it was
> built, and names changed. The design and [`docs/eq-handoff.md`](../../eq-handoff.md) say how it is now.

**Goal:** KEF's EQ controls, sweeps, a suggested best fit and saved profiles in one KEF Now window on Omarchy.

**Architecture:** EQ state, prediction, fitting and the measuring order live in the plugin's RxJS core. A one-shot Python helper does sound and analysis. QML only draws views and sends events.

**Tech Stack:** JS (ES5 style, RxJS 7.8), Python 3 + NumPy, PipeWire (`pw-play`, `pw-record`, `pw-dump`), QML (Quickshell).

**Spec:** `docs/superpowers/specs/2026-12-26-omarchy-eq-design.md`

## Global Constraints

- Core code: `var`, no `return x = f()`, no arrow with an assignment body (`tests/lint.test.js`).
- The bundle `build/kef-core.js` is committed and current.
- EQ controls work without Python packages.
- A guess about hardware is an entry in `assumptions.json`, never a bare constant.

## Review Focus

- KEF Connect changes a field while KEF Now writes another: both survive (Task 1).
- Cancel, a failed sweep, a closed window or a lost speaker mid-run: the user's EQ is written back (Task 3).
- The shell dies mid-run: the next start offers the old EQ (Task 3).
- The recording is clipped, silent, or the wrong mic: a plain message, no curve (Task 2).
- A hand-broken override, calibration, target or profile file: ignored with a message, the app still works (Tasks 1–3).

---

### Task 1: EQ core

**Files:** create `assumptions.json`, `core/assumptions.js`, `core/eq/profile.js`, `core/eq/controls.js`, `core/slices/eq.js`, `core/effects/eq.js`, tests `tests/core/eq-*.test.js`; modify `core/events.js`, `core/reducer.js`, `core/store.js`, `core/selectors.js`, `core/describe.js`.

**Produces:**
- `assumptions.defaults() → { name: value }`, `assumptions.merge(text) → { values, problems }`
- `profile.decode(envelope, version) → { version, raw, values } | null`, `profile.encode(version, raw, values, nullFields) → envelope`; `values` uses the v2 API names in dB and Hz
- `controls.list(ranges) → [{ id, kind: "toggle" | "range" | "choice", … }]`, `controls.clean(patch, ranges) → patch`
- `eqEffect.writeEq(ports, state, scheduler, patch) → Observable<{ ok, values, raw, text }>`
- events `ui/eqOpen`, `ui/eqClose`, `ui/eqSet { values }`, `ui/eqReset`, `eq/read`, `eq/failed`, `eq/writing`, `eq/written`, `assumptions/read`

**Tests:** v2 and v1 round trips keep unknown fields; a write changes only the touched keys of the *current* block; dragging coalesces; a failed write shows the speaker's value again; v2 missing falls back to v1; polling only while open.

### Task 2: Measurement helper

**Files:** create `bin/kef-now-measure`, `tests/test_measure.py`, `tests/measure-loopback.sh`.

**Produces:** commands, each printing one JSON line:
- `devices` → `{ ok, sources: [{ name, label, mic }], sinks: [{ name, label, speaker }] }`
- `cal FILE [--keep DIR]` → `{ ok, path, name, serial, sensitivity, points, from, to, up }`
- `target FILE` → `{ ok, name, points: [[hz, db]] }`
- `level --source --sink --level` → `{ ok, noiseDb, peakDb, snrDb, verdict: "quiet" | "ok" | "loud" | "clipped" | "silent" }`
- `sweep --source --sink --channel --level [--cal] [--keep]` → `{ ok, freqs, db, snrDb, peakDb }`
- `analyze WAV …` → as `sweep`, from a kept recording
- `check [--host] [--write]` → text for people

**Tests:** a synthetic room (known filter, delay, noise, clock drift) comes back within 0.5 dB; the calibration file is subtracted; clipping and silence are errors; a real run through a PipeWire null sink.

### Task 3: Tuning core and profiles

**Files:** create `core/tune/curves.js`, `core/tune/targets.js`, `core/tune/fit.js`, `core/tune/plan.js`, `core/slices/tune.js`, `core/slices/profiles.js`, `core/effects/tune.js`, `core/effects/profiles.js`, tests.

**Produces:**
- `curves.average([db]) → db` (power), `curves.align(db, target, range)`, `curves.rms(db, target, range, clip)`, `curves.dips(…)`
- `fit.predict(session, values) → db`, `fit.suggest(session, target, options) → { values, rms }`
- `plan.steps(assumptions, original) → [{ key, axis, level, values, channel }]`
- `ui/tuneCalibrate` runs the whole chain unattended: ready, level check, countdown, sweeps with retries, suggest, verify and refine, keep the best measured, save a profile, notify
- a session is `{ positions: [{ name, curves }], … }`; the fit takes positions with weights
- selectors `eqView(state)`

**Tests:** the fit finds a known combination and matches brute force; the measuring order; a full unattended run against a simulated speaker whose settings interact; a noisy sweep is retried; the result is never worse than the user's own EQ; every restore path in Review Focus.

### Task 4: Window

**Files:** create `EqWindow.qml`, `FreqChart.qml`, `FilePicker.qml`, `tests/qml/`; modify `Service.qml`, `Panel.qml`, `hypr/windows.lua`, `i18n/en.json`.

**Check:** the window renders with stubs of the shell's modules, for each tab, with data and without.

### Task 5: Docs, CI, install

`docs/eq-test-guide.md` (what to run on the real speaker and mic, in order), endpoint cards, README, `python3-numpy` in CI, `kef-now-measure` on PATH.
