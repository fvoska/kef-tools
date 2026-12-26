// Whole calibration runs: a simulated speaker in a simulated room, the real
// core, and a clock that takes no time.
const test = require("node:test")
const assert = require("node:assert/strict")
const Rx = require("rxjs")
const { E } = require("../../core/events.js")
const { createStore, defaultEffects } = require("../../core/store.js")
const { logEffect } = require("../../core/effects/log.js")
const curves = require("../../core/tune/curves.js")
const sel = require("../../core/selectors.js")
const { fakePorts } = require("../helpers/ports.js")
const { fakeSpeaker } = require("../helpers/fake-speaker.js")
const { clock } = require("../helpers/virtual-time.js")
const { room } = require("../helpers/room.js")

const MINUTE = 60000
const line = (o) => ({ code: 0, stdout: JSON.stringify(o) + "\n" })
const UMIK = { name: "umik", label: "Umik-1", match: true }
const KEF = { name: "kef", label: "KEF LSX II LT", match: true }

// options: speaker (fakeSpeaker's), room (room.js's), settings, devices,
// saved (calibration.json), profiles (eq-profiles.json), assumptions,
// sweep(call) → an answer to give in place of the room's, or undefined.
function setup(options) {
  const o = options || {}
  const { scheduler, wait } = clock()
  const speaker = fakeSpeaker(scheduler, o.speaker)
  const hear = room(o.room)
  const sweeps = []
  let awake = 0
  const run = (argv) => {
    if (argv[0] === "systemd-inhibit") return new Rx.Observable(() => { awake++; return () => { awake-- } })
    const arg = (name) => { const i = argv.findIndex((x) => x === name || x.startsWith(name + "=")); return i < 0 ? "" : argv[i].includes("=") ? argv[i].split("=")[1] : argv[i + 1] }
    if (argv[3] === "devices") return Rx.timer(50, scheduler).pipe(Rx.map(() => line(Object.assign({ ok: true, numpy: true, sources: [UMIK], sinks: [KEF] }, o.devices))))
    if (argv[3] !== "sweep") return Rx.timer(20, scheduler).pipe(Rx.map(() => o.file ? line(o.file(argv)) : { code: 1, stdout: "" }))
    // The room is heard as the EQ is in the middle of the sweep.
    return Rx.timer(4000, scheduler).pipe(Rx.map(() => {
      const call = { channel: arg("--channel"), level: Number(arg("--level")), label: arg("--label"), cal: arg("--cal"),
        eq: Object.assign({}, speaker.eq), at: scheduler.now(), n: sweeps.length }
      sweeps.push(call)
      return call
    }), Rx.delay(3000, scheduler), Rx.map((call) => {
      const own = o.sweep && o.sweep(call, api)
      if (own) return line(own)
      return line({ ok: true, db: hear(call.eq, call.channel).map((v) => Math.round(v * 100) / 100), snrDb: 65 + call.level, peakDb: call.level - 20, delayMs: 120 })
    }))
  }
  const answer = () => Rx.timer(5, scheduler).pipe(Rx.map(() => true))
  const saved = { tune: null, profiles: null }
  const ports = fakePorts({
    now: () => scheduler.now(), http: speaker.http, run: run,
    saveTune: (text) => { saved.tune = text; return answer() }, saveProfiles: (text) => { saved.profiles = text; return answer() },
    saveSettings: answer, saveLog: answer
  })
  const store = createStore(ports, { scheduler: scheduler, effects: defaultEffects.filter((f) => f !== logEffect) })
  const seen = []
  store.state$.subscribe(() => {})
  const send = (type, payload) => store.dispatch(Object.assign({ type: type }, payload))
  const state = () => store.getState()
  const api = { speaker, store, ports, send, wait, state, sweeps, saved, seen, awake: () => awake, tune: () => state().tune, scheduler, hear }
  if (o.assumptions) send(E.ASSUMPTIONS_READ, { text: JSON.stringify(o.assumptions) })
  send(E.SETTINGS_READ, { text: JSON.stringify(Object.assign({ host: "kef.local" }, o.settings)) })
  send(E.TUNE_LOADED, { text: o.saved || "" })
  send(E.PROFILES_READ, { text: o.profiles || "" })
  wait(500)
  send(E.UI_EQ_OPEN)
  wait(500)
  return api
}
const notices = (t) => t.ports.callsTo("notify").map((c) => c.args[0])
const tuned = (eq) => ({ desk: eq.deskMode ? eq.deskModeSetting : 0, wall: eq.wallMode ? eq.wallModeSetting : 0, treble: eq.trebleAmount, bass: eq.bassExtension })

test("one button: a measured, applied and saved result, without anyone there", () => {
  const t = setup({ speaker: { eq: { deskMode: true, deskModeSetting: -8, trebleAmount: 2 } } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(1000)
  assert.equal(t.awake(), 1)
  t.wait(10 * MINUTE)
  const s = t.tune()
  assert.equal(s.run, null)
  assert.equal(s.failure, null)
  assert.equal(t.awake(), 0)

  const best = s.session.results[s.session.best]
  const before = s.session.results[0]
  assert.equal(before.kind, "before")
  assert.equal(best.kind, "suggestion")
  assert.ok(best.rms < before.rms - 1, best.rms + " against " + before.rms)
  // What is on the speaker is what won, and everything else is untouched.
  assert.deepEqual(tuned(t.speaker.eq), best.levels)
  assert.equal(t.speaker.eq.subwooferGain, 0)
  assert.equal(t.speaker.eq.later, 1)
  // Saved, and it can be told from the chart of before and after.
  const p = t.state().profiles.list
  assert.equal(p.length, 1)
  assert.match(p[0].name, /^Calibrated \d{4}-\d\d-\d\d \d\d:\d\d$/)
  assert.deepEqual(tuned(p[0].values), best.levels)
  assert.equal(p[0].rms.after, p[0].rms.after)
  assert.ok(p[0].rms.after < p[0].rms.before)
  assert.equal(JSON.parse(t.saved.profiles).profiles.length, 1)
  assert.equal(JSON.parse(t.saved.tune).restore, null)
  assert.deepEqual(notices(t).map((n) => n.title.key), ["tune.doneTitle"])
})

test("the level check comes first and starts quiet; the countdown follows; the rest needs no one", () => {
  const t = setup()
  const phases = []
  t.store.state$.subscribe((s) => { const p = s.tune.run && s.tune.run.phase; if (p && phases[phases.length - 1] !== p) phases.push(p) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.deepEqual(phases, ["ready", "level", "countdown", "sweep", "verify"])
  assert.equal(t.sweeps[0].level, -40)
  assert.ok(t.sweeps.every((x) => x.level <= -12))
  // Both channels are checked while the user is there, then 20 s to leave.
  const level = t.sweeps.filter((x) => x.label === "level")
  assert.deepEqual([...new Set(level.map((x) => x.channel))], ["left", "right"])
  assert.ok(t.sweeps[level.length].at - level[level.length - 1].at >= 20000)
  // Every sweep of a state ran with that state, settled.
  const desk = t.sweeps.filter((x) => x.label === "desk -5")
  assert.deepEqual(desk.map((x) => [x.channel, x.eq.deskMode, x.eq.deskModeSetting, x.eq.wallMode, x.eq.trebleAmount]),
    [["left", true, -5, false, 0], ["right", true, -5, false, 0]])
})

test("skipping the countdown", () => {
  const t = setup({ assumptions: { leaveSeconds: 600 } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(MINUTE)
  assert.equal(t.tune().run.phase, "countdown")
  t.send(E.UI_TUNE_GO)
  t.wait(100)
  assert.equal(t.tune().run.phase, "sweep")
})

test("settings that influence each other: what was measured corrects the model, and the best sweep wins", () => {
  const t = setup({ room: { seed: 15, interact: 9 }, settings: { calibration: { target: "flat" } }, assumptions: { refineRounds: 3 } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  const s = t.tune().session
  const tries = s.results.filter((r) => r.kind === "suggestion")
  assert.ok(tries.length >= 2, "rounds: " + tries.length)
  assert.equal(s.results[s.best].rms, Math.min(...s.results.map((r) => r.rms)))
  assert.deepEqual(tuned(t.speaker.eq), s.results[s.best].levels)
  // The corrected model knows the swept point better than the first one did.
  const miss = (r) => curves.distance(r.db, r.predicted, curves.span([35, 16000]))
  assert.ok(miss(tries[1]) < miss(tries[0]), miss(tries[1]) + " against " + miss(tries[0]))
})

test("never worse than before: the user's own EQ stays when nothing measures better", () => {
  // Whatever calibration suggests sounds bad; only the user's EQ is good.
  const mine = { deskMode: true, deskModeSetting: -2.5, trebleAmount: 0.75 }
  const target = curves.fromPoints(require("../../core/assumptions.js").defaults().targets.harman)
  const t = setup({ speaker: { eq: mine }, sweep: (c) => (c.label === "before"
    ? { ok: true, db: target, snrDb: 45, peakDb: -40 } : undefined) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.equal(t.tune().session.results[t.tune().session.best].kind, "before")
  assert.deepEqual(tuned(t.speaker.eq), { desk: -2.5, wall: 0, treble: 0.75, bass: "standard" })
  assert.equal(t.state().profiles.list.length, 0)
  assert.equal(notices(t)[0].body.key, "tune.doneSame")
})

test("a noisy sweep is done again after a wait; the run still ends well", () => {
  const bad = new Set([9, 10])
  const t = setup({ sweep: (c) => (bad.has(c.n) ? { ok: true, db: curves.zeros(), snrDb: 4, peakDb: -30 }
    : c.n === 15 ? { ok: false, error: "record", text: "the mic gives no sound" } : undefined) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(12 * MINUTE)
  assert.equal(t.tune().failure, null)
  assert.ok(t.tune().session.best >= 0)
  const again = t.sweeps[10].at - t.sweeps[9].at
  assert.ok(again >= 10000 && again < 11000, "waited " + again)
  assert.equal(t.sweeps[9].label, t.sweeps[11].label)
  assert.equal(t.sweeps[9].channel, t.sweeps[11].channel)
})

test("noise that does not end: the run stops, the user's EQ is back, and it says why", () => {
  const mine = { wallMode: true, wallModeSetting: -4, bassExtension: "less", trebleAmount: -0.5 }
  const t = setup({ speaker: { eq: mine }, sweep: (c) => (c.n > 12 ? { ok: true, db: curves.zeros(), snrDb: 4, peakDb: -30 } : undefined) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(12 * MINUTE)
  assert.equal(t.tune().run, null)
  assert.equal(t.tune().failure.error, "noisy")
  assert.equal(t.tune().restore, null)
  assert.deepEqual(tuned(t.speaker.eq), { desk: 0, wall: -4, treble: -0.5, bass: "less" })
  assert.deepEqual([notices(t)[0].title.key, notices(t)[0].body.key], ["tune.failedTitle", "tune.error.noisy"])
  assert.equal(t.awake(), 0)
})

for (const [what, stop] of [["cancel", E.UI_TUNE_CANCEL], ["closing the window", E.UI_EQ_CLOSE]]) {
  test(what + " during the sweeps stops the sound and puts the EQ back", () => {
    const t = setup({ speaker: { eq: { trebleAmount: 1.25, deskMode: true, deskModeSetting: -1 } } })
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(100000)
    assert.equal(t.tune().run.phase, "sweep")
    assert.notDeepEqual(tuned(t.speaker.eq), { desk: -1, wall: 0, treble: 1.25, bass: "standard" })
    t.send(stop)
    const n = t.sweeps.length
    t.wait(3000)
    assert.deepEqual(tuned(t.speaker.eq), { desk: -1, wall: 0, treble: 1.25, bass: "standard" })
    assert.equal(t.tune().run, null)
    assert.equal(t.tune().failure.error, "cancelled")
    t.wait(5 * MINUTE)
    assert.equal(t.sweeps.length, n)
    assert.equal(notices(t).length, 0)
  })
}

test("cancel while an EQ write is on its way: the user's EQ still wins", () => {
  for (let at = 60000; at < 62000; at += 40) {
    const t = setup({ speaker: { eq: { trebleAmount: 1.25 }, applyMs: 300 }, assumptions: { leaveSeconds: 20 } })
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(at)
    t.send(E.UI_TUNE_CANCEL)
    t.wait(5000)
    assert.equal(t.speaker.eq.trebleAmount, 1.25, "cancelled at " + at)
    assert.equal(t.speaker.eq.deskMode, false)
  }
})

test("the volume was changed during the run: stop, as the sweeps no longer compare", () => {
  const t = setup({ sweep: (c, api) => { if (c.n === 8) api.speaker.push("player:volume", { type: "i32_", i32_: 12 }) } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.equal(t.tune().failure.error, "volume")
  assert.equal(t.sweeps.length <= 10, true)
})

test("the speaker goes away: its EQ is put back when it returns", () => {
  const t = setup({ speaker: { eq: { trebleAmount: 1.25, bassExtension: "less" } } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(100000)
  t.speaker.down = true
  t.wait(5 * MINUTE)
  assert.equal(t.tune().failure.error, "eq")
  assert.notEqual(t.tune().restore, null)
  assert.notEqual(t.speaker.eq.bassExtension, "less")
  t.speaker.down = false
  t.wait(MINUTE)
  assert.deepEqual(tuned(t.speaker.eq), { desk: 0, wall: 0, treble: 1.25, bass: "less" })
  assert.equal(t.tune().restore, null)
})

test("the shell died during a run: the next start puts the EQ back", () => {
  const a = setup({ speaker: { eq: { trebleAmount: 1.25 } } })
  a.send(E.UI_TUNE_CALIBRATE)
  a.wait(120000)
  const eq = Object.assign({}, a.speaker.eq)
  assert.notEqual(JSON.parse(a.saved.tune).restore, null)
  const b = setup({ speaker: { eq: eq }, saved: a.saved.tune })
  b.wait(3000)
  assert.equal(b.speaker.eq.trebleAmount, 1.25)
  assert.equal(JSON.parse(b.saved.tune).restore, null)
  assert.equal(notices(b)[0].body.key, "tune.restored")
})

test("the shell died and the user has set another EQ since: it is left alone", () => {
  const a = setup({ speaker: { eq: { trebleAmount: 1.25 } } })
  a.send(E.UI_TUNE_CALIBRATE)
  a.wait(120000)
  const b = setup({ speaker: { eq: { trebleAmount: -2, deskMode: true, deskModeSetting: -7 } }, saved: a.saved.tune })
  b.wait(3000)
  assert.equal(b.speaker.eq.trebleAmount, -2)
  assert.equal(b.tune().restore, null)
})

test("what is wrong shows before the user leaves, and nothing was changed", () => {
  const cases = [
    [{ devices: { sources: [] } }, "noMic"],
    [{ devices: { sinks: [{ name: "x", label: "Built-in", match: false }] } }, "noOutput"],
    [{ devices: { numpy: false } }, "noNumpy"],
    [{ settings: { calibration: { mic: "gone" } } }, "noMic"],
    [{ sweep: () => ({ ok: false, error: "notHeard", text: "" }) }, "notHeard"],
    [{ sweep: (c) => (c.channel === "right" ? { ok: false, error: "notHeard", text: "" } : undefined) }, "noRight"],
    [{ sweep: (c) => ({ ok: true, db: curves.zeros(), snrDb: 10 + (c.level + 40) / 10, peakDb: -60 }) }, "quiet"],
    [{ sweep: () => ({ ok: false, error: "clipped", text: "" }) }, "clipped"],
    [{ speaker: { version: 0 } }, "eq"]
  ]
  for (const [options, error] of cases) {
    const t = setup(options)
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(2 * MINUTE)
    assert.equal(t.tune().failure && t.tune().failure.error, error)
    assert.equal(t.speaker.eqWrites.length, 0, error)
  }
})

test("a speaker in standby is woken on the PC's input first", () => {
  const t = setup({ speaker: { status: "standby", source: "wifi" } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.equal(t.speaker.source, "usb")
  assert.equal(t.tune().failure, null)
  assert.ok(t.tune().session.best >= 0)
  assert.ok(t.sweeps[0].at > 9000)
})

test("measure this: sweeps the EQ as it is and changes nothing", () => {
  const t = setup({ speaker: { eq: { trebleAmount: 2 } } })
  t.send(E.UI_TUNE_MEASURE)
  t.wait(2 * MINUTE)
  assert.equal(t.speaker.eqWrites.length, 0)
  const s = t.tune().session
  assert.equal(s.results.length, 1)
  assert.equal(s.results[0].kind, "now")
  assert.equal(s.results[0].levels.treble, 2)
  assert.equal(s.results[0].predicted, null)
})

test("measure this after a calibration joins it, with its prediction", () => {
  const t = setup()
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  const before = t.tune().session.results.length
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(2000)
  t.send(E.UI_TUNE_MEASURE)
  t.wait(2 * MINUTE)
  const s = t.tune().session
  assert.equal(s.results.length, before + 1)
  const last = s.results[before]
  assert.ok(curves.distance(last.db, last.predicted, curves.span([35, 16000])) < 0.5)
})

test("while it runs, the controls do not write and a second start does nothing", () => {
  const t = setup()
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(90000)
  const writes = t.speaker.eqWrites.length
  const step = t.tune().run.step
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 3 } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(20)
  assert.deepEqual(t.state().eq.pending, {})
  assert.equal(t.speaker.eqWrites.length, writes)
  assert.equal(t.tune().run.step, step)
})

test("a saved measurement comes back after a restart; a damaged file does not break anything", () => {
  const a = setup()
  a.send(E.UI_TUNE_CALIBRATE)
  a.wait(10 * MINUTE)
  const b = setup({ saved: a.saved.tune })
  assert.deepEqual(b.tune().session, a.tune().session)
  for (const text of ["{", "[]", '{"session":{"positions":[{"neutral":[1]}]}}', '{"session":5,"restore":{"values":1}}']) {
    const c = setup({ saved: text, profiles: text })
    assert.equal(c.tune().session, null)
    assert.equal(c.tune().restore, null)
  }
})

test("the mic's file is kept in the settings and given to every sweep", () => {
  const info = { ok: true, path: "/cfg/kef-now/mic/7001234_90deg.txt", name: "7001234_90deg.txt", serial: "7001234", up: true }
  const t = setup({ file: (argv) => (argv[3] === "cal" && argv[argv.length - 1] === "/dl/7001234_90deg.txt" ? info : { ok: false, error: "file", text: "no" }) })
  t.send(E.UI_TUNE_CAL_FILE, { path: "/dl/7001234_90deg.txt" })
  t.wait(100)
  assert.equal(t.state().settings.calibration.file, info.path)
  assert.equal(t.tune().cal.info.serial, "7001234")
  // Another file that is not one leaves it as it was.
  t.send(E.UI_TUNE_CAL_FILE, { path: "/dl/cat.png" })
  t.wait(100)
  assert.equal(t.state().settings.calibration.file, info.path)
  assert.equal(t.tune().cal.error.error, "file")
  t.send(E.UI_TUNE_MEASURE)
  t.wait(MINUTE)
  assert.ok(t.sweeps.length > 0 && t.sweeps.every((s) => s.cal === info.path))
})

test("profiles: save, apply, rename, delete", () => {
  const t = setup({ speaker: { eq: { trebleAmount: 1, subwooferGain: -3 } } })
  t.send(E.UI_PROFILE_SAVE, { name: "  Evening  " })
  t.send(E.UI_PROFILE_SAVE, { name: "   " })
  t.wait(50)
  const [p] = t.state().profiles.list
  assert.equal(t.state().profiles.list.length, 1)
  assert.equal(p.name, "Evening")
  t.send(E.UI_EQ_SET, { values: { trebleAmount: -3, subwooferGain: 5, deskMode: true } })
  t.wait(2000)
  assert.equal(t.speaker.eq.trebleAmount, -3)
  t.send(E.UI_PROFILE_APPLY, { id: p.id })
  t.wait(2000)
  assert.deepEqual([t.speaker.eq.trebleAmount, t.speaker.eq.subwooferGain, t.speaker.eq.deskMode], [1, -3, false])
  t.send(E.UI_PROFILE_RENAME, { id: p.id, name: "Night" })
  t.wait(50)
  assert.equal(JSON.parse(t.saved.profiles).profiles[0].name, "Night")
  t.send(E.UI_PROFILE_DELETE, { id: p.id })
  t.wait(50)
  assert.deepEqual(JSON.parse(t.saved.profiles).profiles, [])
})

test("the owner's UMIK-1 files, through the real helper: picked, kept, and used", () => {
  const os = require("node:os")
  const fs = require("node:fs")
  const path = require("node:path")
  const { execFileSync } = require("node:child_process")
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "kef-now-"))
  const helper = path.resolve(__dirname, "../../bin/kef-now-measure")
  const fixture = (name) => path.resolve(__dirname, "../fixtures/umik-1", name)
  const t = setup({ file: (argv) => {
    assert.equal(argv[5], "/cfg/kef-now/mic")
    const args = argv.slice(3).map((a) => (a === "/cfg/kef-now/mic" ? keep : a))
    return JSON.parse(execFileSync("python3", ["-I", helper, ...args], { encoding: "utf8" }))
  } })
  for (const [name, hint] of [["7154737.txt", "tune.pointAt"], ["7154737_90deg.txt", "tune.pointUp"]]) {
    t.send(E.UI_TUNE_CAL_FILE, { path: fixture(name) })
    t.wait(100)
    const v = sel.views(t.state(), {}).eq.tune.cal
    assert.deepEqual([v.name, v.hint.key, v.error], [name, hint, null])
    assert.equal(t.state().settings.calibration.file, path.join(fs.realpathSync(keep), name))
    assert.deepEqual(fs.readFileSync(path.join(keep, name)), fs.readFileSync(fixture(name)))
  }
  fs.rmSync(keep, { recursive: true })
})
