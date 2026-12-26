// Whole calibration runs: a simulated speaker in a simulated room, the real
// core, and a clock that takes no time (tests/helpers/calibration.js).
const test = require("node:test")
const assert = require("node:assert/strict")
const { E } = require("../../core/events.js")
const curves = require("../../core/tune/curves.js")
const sel = require("../../core/selectors.js")
const fit = require("../../core/tune/fit.js")
const { plainRows } = require("../helpers/fake-speaker.js")
const { errorText } = require("../../core/tune/view.js")
const { setup, MINUTE } = require("../helpers/calibration.js")
const { whole } = require("../helpers/room.js")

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
  assert.ok(best.rms < before.rms - 0.4, best.rms + " against " + before.rms)
  // What is on the speaker is what won, and everything else is untouched.
  assert.deepEqual(tuned(t.speaker.eq), best.levels)
  assert.equal(t.speaker.eq.subwooferGain, 0)
  assert.equal(t.speaker.eq.later, 1)
  // Saved, and it can be told from the chart of before and after.
  const p = t.state().profiles.list
  assert.equal(p.length, 1)
  assert.match(p[0].name, /^Calibrated \d{4}-\d\d-\d\d \d\d:\d\d$/)
  assert.deepEqual(tuned(p[0].values), best.levels)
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
  // The response takes both together and each alone; one setting only both.
  const channels = (label) => t.sweeps.filter((x) => x.label === label).map((x) => x.channel)
  assert.deepEqual(channels("neutral"), ["both", "left", "right"])
  assert.deepEqual(channels("suggestion 1"), ["both", "left", "right"])
  assert.deepEqual(channels("again"), ["both"])
  // The sweep of a state ran with that state, settled.
  const desk = t.sweeps.filter((x) => x.label === "desk -5")
  assert.deepEqual(desk.map((x) => [x.channel, x.eq.deskMode, x.eq.deskModeSetting, x.eq.wallMode, x.eq.trebleAmount]), [["both", true, -5, false, 0]])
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
})

test("never worse than before: the user's own EQ stays when nothing measures better", () => {
  // Whatever calibration suggests sounds bad; only the user's EQ is good.
  const mine = { deskMode: true, deskModeSetting: -2.5, trebleAmount: 0.75 }
  const target = curves.fromPoints(require("../../core/assumptions.js").defaults().targets.harman)
  const t = setup({ speaker: { eq: mine }, sweep: (c) => (c.label === "before"
    ? { ok: true, db: c.channel === "both" ? target : target.map((v) => v - 3.01), snrDb: 45, peakDb: -40 } : undefined) })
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
  assert.ok(again >= 9500 && again < 11000, "waited " + again)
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

// ------------------------------------------------------------ what the speaker allows

test("a speaker with a smaller range: the test levels fit what it says", () => {
  const range = (name, min, max, step) => ({ name, descriptor: { range: { min, max, step } } })
  const t = setup({ speaker: { rows: [range("deskModeSetting", -6, 0, 0.5), range("wallModeSetting", -6, 0, 0.5), range("trebleAmount", -2, 2, 0.5)] } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.equal(t.tune().failure, null)
  const levels = t.tune().session.results.filter((r) => r.kind === "axis").map((r) => r.axis + " " + r.level)
  assert.deepEqual(levels, ["desk -3", "desk -6", "wall -3", "wall -6", "treble -2", "treble 2", "bass less", "bass extra"])
})

test("a speaker that silently takes less: that level is left out, the rest goes on", () => {
  const t = setup({ speaker: { limits: { deskModeSetting: [-6, 0], trebleAmount: [-2, 2] } } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(12 * MINUTE)
  assert.equal(t.tune().failure, null)
  const s = t.tune().session
  assert.deepEqual(s.positions[0].effects.desk.map((e) => e.level), [-5])
  assert.equal("treble" in s.positions[0].effects, false)
  assert.ok(s.best >= 0)
  assert.ok(t.speaker.eq.deskMode === false || t.speaker.eq.deskModeSetting >= -5)
})

// ------------------------------------------------------------ the subwoofer

const withSub = (eq, knob, more) => Object.assign({ speaker: { eq: Object.assign({ subwooferCount: 1, highPassMode: true, highPassModeFreq: 65, subOutLPFreq: 55 }, eq) },
  room: { seed: 2, sub: { knob, ms: 4 } } }, more)

test("with a sub: crossover, level and polarity are chosen, then the settings on top", () => {
  const t = setup(withSub({ subwooferPolarity: "normal", subwooferGain: -6 }, 0))
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(15 * MINUTE)
  assert.equal(t.tune().failure, null)
  const s = t.tune().session
  assert.ok(s.results[s.best].rms < s.results[0].rms - 0.5, s.results[s.best].rms + " against " + s.results[0].rms)
  // The user's own crossover first, then five more; three bass sweeps each.
  assert.equal(s.sub.tried.length, 6)
  assert.deepEqual([s.sub.tried[0].high, s.sub.tried[0].low], [65, 55])
  assert.equal(t.sweeps.filter((x) => x.bass).length, 18)
  assert.ok(t.sweeps.filter((x) => x.bass).every((x) => x.channel === "both"))
  assert.equal(s.sub.rms, Math.min(...s.sub.tried.map((x) => x.rms)))
  // On the speaker: what won, as own settings.
  const best = s.results[s.best]
  if (best.kind !== "before") {
    assert.deepEqual([t.speaker.eq.highPassModeFreq, t.speaker.eq.subOutLPFreq], [s.sub.high, s.sub.low])
    assert.equal(t.speaker.eq.subwooferPolarity, s.sub.inverted ? "inverted" : "normal")
    assert.equal(t.speaker.eq.subwooferGain, best.levels.sub)
    assert.equal(t.speaker.eq.subwooferPreset, "custom")
  }
  // The first crossover is swept before the countdown.
  const first = t.sweeps.findIndex((x) => x.bass)
  assert.ok(t.sweeps[first + 3].at - t.sweeps[first + 2].at > 20000)
})

test("the sub's level is predicted without a sweep of it", () => {
  const t = setup(withSub({}, 0))
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(15 * MINUTE)
  const p = t.tune().session.positions[0]
  const eq = (gain) => Object.assign({}, t.tune().session.original, { deskMode: false, wallMode: false, trebleAmount: 0, bassExtension: "standard" },
    { subwooferGain: gain, highPassMode: t.tune().session.sub.high > 0, highPassModeFreq: t.tune().session.sub.high, subOutLPFreq: t.tune().session.sub.low,
      subwooferPolarity: t.tune().session.sub.inverted ? "inverted" : "normal" })
  for (const gain of [-6, 3]) {
    const told = fit.predict(p, Object.assign({}, p.levels, { sub: gain }))
    const off = curves.distance(told, whole(t.hear, eq(gain)), curves.span([30, 400]))
    assert.ok(off < 0.6, off + " at " + gain)
  }
})

test("the sub's own knob: the user is told before leaving, and by how much", () => {
  for (const [knob, error] of [[-25, "subUp"], [22, "subDown"], [-70, "subSilent"]]) {
    const t = setup(withSub({ trebleAmount: 1 }, knob))
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(3 * MINUTE)
    assert.equal(t.tune().failure.error, error)
    if (error !== "subSilent") assert.ok(Math.abs(Number(t.tune().failure.text) - Math.abs(knob)) < 8, t.tune().failure.text)
    // Nothing is left of the check.
    assert.deepEqual([t.speaker.eq.trebleAmount, t.speaker.eq.subwooferGain, t.speaker.eq.subwooferPolarity], [1, 0, "normal"])
  }
})

test("a sub that is left out, or none: no bass sweeps, and its settings stay", () => {
  for (const o of [withSub({ subwooferGain: 3 }, 0, { settings: { calibration: { sub: false } } }), { speaker: { eq: { subwooferCount: 0 } } }]) {
    const t = setup(o)
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(12 * MINUTE)
    assert.equal(t.tune().failure, null)
    assert.equal(t.sweeps.some((x) => x.bass), false)
    assert.equal(t.speaker.eq.subwooferGain, o.settings ? 3 : 0)
    assert.equal(t.speaker.eq.subOutLPFreq, 55)
  }
})

test("cancel during the subwoofer part puts its settings back too", () => {
  const mine = { subwooferPreset: "kc62", subOutLPFreq: 47.5, highPassModeFreq: 67.5, subwooferGain: -1, subwooferPolarity: "inverted" }
  const t = setup(withSub(mine, 0))
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(110000)
  assert.equal(t.tune().run.phase, "sweep")
  assert.equal(t.speaker.eq.subwooferPreset, "custom")
  t.send(E.UI_TUNE_CANCEL)
  t.wait(5000)
  for (const k in mine) assert.equal(t.speaker.eq[k], mine[k], k)
})

test("a volume on the PC that changes during the run stops it", () => {
  const t = setup({ sweep: (c) => (c.n === 9 ? { ok: true, db: curves.zeros(), snrDb: 45, peakDb: -40, outputDb: 0, micDb: -8 } : undefined) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.equal(t.tune().failure.error, "pcVolume")
})

// ------------------------------------------------------------ live

test("the curve of a sweep grows while it plays, and what is done stays in the picture", () => {
  const t = setup()
  const lengths = []
  let live = null
  const sub = t.store.views$.subscribe((v) => { live = v.live; lengths.push(v.live.on ? v.live.line.length : -1) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(75000)
  while (live.line.length < 100) t.wait(50)
  assert.equal(live.on, true)
  const done = live.parts.filter((p) => p.done).length
  assert.ok(done >= 1)
  assert.equal(live.ghosts.length, done)
  assert.equal(live.parts.filter((p) => p.on).length, 1)
  // Twenty more points at a time, from nothing to the whole curve.
  assert.ok([20, 40, 120, 240].every((n) => lengths.includes(n)))
  // At the target's height, not where the mic heard it (58 dB lower).
  assert.ok(live.line.length > 0 && live.line.slice(24).every((v) => v > -30 && v < 25), JSON.stringify(live.line))
  t.wait(10 * MINUTE)
  assert.deepEqual(live, { on: false })
  sub.unsubscribe()
})

// ------------------------------------------------------------ effects apps

const shownFilters = (t) => sel.views(t.state(), {}).eq.tune.filters

test("EasyEffects on the way to the speaker: a warning, in the log too, and calibration still runs", () => {
  const t = setup({ devices: { sinks: [{ name: "kef", label: "KEF", match: true, filters: ["EasyEffects"], playing: [] }], effects: ["EasyEffects"] } })
  assert.deepEqual(shownFilters(t), { key: "tune.filterOn", args: ["EasyEffects"] })
  const lines = []
  t.onEvent((e) => { if (e.type === E.LOG_LINE) lines.push(e.level + " " + e.text) })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(10 * MINUTE)
  assert.equal(t.tune().failure, null)
  assert.ok(lines.some((l) => /^warn .*EasyEffects can change what plays/.test(l)))
})

test("an effects app that is on but not seen on the way: a softer warning; none without one", () => {
  const sinks = [{ name: "kef", label: "KEF", match: true, filters: [], playing: [] }, { name: "other", label: "Headphones", match: false, filters: ["My EQ"], playing: [] }]
  assert.deepEqual(shownFilters(setup({ devices: { sinks, effects: ["JamesDSP"] } })), { key: "tune.filterRunning", args: ["JamesDSP"] })
  assert.equal(shownFilters(setup({ devices: { sinks, effects: [] } })), null)
  // For the chosen output, not the first.
  assert.deepEqual(shownFilters(setup({ devices: { sinks, effects: [] }, settings: { calibration: { output: "other" } } })), { key: "tune.filterOn", args: ["My EQ"] })
})

test("the warning comes and goes by itself while the window is open", () => {
  const devices = { sinks: [{ name: "kef", label: "KEF", match: true, filters: [], playing: [] }], effects: [] }
  const t = setup({ devices })
  assert.equal(shownFilters(t), null)
  devices.effects = ["EasyEffects"]
  t.wait(11000)
  assert.equal(shownFilters(t).key, "tune.filterRunning")
  devices.effects = []
  t.wait(11000)
  assert.equal(shownFilters(t), null)
  // Not asked for with the window closed.
  t.send(E.UI_EQ_CLOSE)
  const asked = t.ports.callsTo("run").length
  t.wait(60000)
  assert.equal(t.ports.callsTo("run").length, asked)
})

// ------------------------------------------------- firmware that wants signed changes

for (const signed of ["eq", "all"]) {
  test("a whole calibration on a speaker that takes only signed changes (" + signed + ")", () => {
    const t = setup({ speaker: { signed, eq: { deskMode: true, deskModeSetting: -8 }, rows: plainRows() } })
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(12 * MINUTE)
    assert.equal(t.tune().run, null)
    assert.equal(t.tune().failure, null)
    const s = t.tune().session
    assert.ok(s.results[s.best].rms < s.results[0].rms)
    assert.ok(t.speaker.signedBodies.length > 10)
    assert.equal(t.speaker.signedBodies.filter((b) => b.register).length, 1)
  })
}

// ------------------------------------------------------------ the volume

const calibrated = (options, minutes) => {
  const t = setup(options)
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait((minutes || 12) * MINUTE)
  assert.equal(t.tune().run, null)
  return t
}
// The volumes that counted sweeps were made at.
const sweptAt = (t) => Array.from(new Set(t.sweeps.filter((s) => s.label !== "level").map((s) => s.volume)))

test("loud enough at the user's volume: it is left alone", () => {
  const t = calibrated({})
  assert.equal(t.tune().failure, null)
  assert.equal(t.speaker.volumes, undefined)
  assert.equal(t.tune().session.volume, 30)
})

test("too quiet: the speaker is turned up step by step before the countdown, and back at the end", () => {
  const t = setup({ quiet: 40 })
  t.send(E.UI_TUNE_CALIBRATE)
  while (t.tune().run.phase !== "countdown") t.wait(500)
  assert.deepEqual(t.speaker.volumes, [35, 40, 45, 50])
  t.wait(12 * MINUTE)
  assert.equal(t.tune().failure, null)
  assert.deepEqual(t.speaker.volumes, [35, 40, 45, 50, 30])
  assert.deepEqual(sweptAt(t), [50])
  assert.equal(t.tune().session.volume, 50)
  assert.equal(t.tune().restore, null)
  assert.equal(t.state().speaker.volume, 30)
  // Louder only after the loudest sweep was too quiet.
  const first = t.sweeps.findIndex((s) => s.volume > 30)
  assert.equal(t.sweeps[first - 1].level, -12)
})

test("it goes no higher than the cap, or the user's own highest volume; good enough there is good", () => {
  for (const [volume, options, top, error] of [
    [40, { quiet: 57 }, 60, undefined], [40, { quiet: 60 }, 60, "quiet"], [40, { quiet: 57, settings: { limitMax: 42 } }, 42, "quiet"],
    [40, { quiet: 57, assumptions: { autoVolume: { highest: 45 } } }, 45, "quiet"], [60, { quiet: 73, settings: { limitMax: 80 } }, 80, undefined]]) {
    options.speaker = { volume }
    const t = calibrated(options)
    assert.equal(t.tune().failure ? t.tune().failure.error : undefined, error, JSON.stringify(options))
    assert.equal(Math.max.apply(null, t.speaker.volumes), top)
    assert.equal(t.speaker.volume, volume)
    if (error) assert.deepEqual(errorText(t.tune().failure), { key: "tune.error.quietAt", args: [top] })
  }
})

test("a user who listens louder than the cap is never turned up, nor down", () => {
  const t = calibrated({ quiet: 90, speaker: { volume: 72 } })
  assert.equal(t.tune().failure.error, "quiet")
  assert.equal(t.speaker.volumes, undefined)
})

test("nothing heard at all: not turned up far, as something else is wrong", () => {
  const t = calibrated({ quiet: 300, speaker: { volume: 12 } })
  assert.deepEqual(t.speaker.volumes, [17, 22, 27, 30, 12])
  assert.deepEqual(errorText(t.tune().failure), { key: "tune.error.notHeardAt", args: [30] })
  const loud = calibrated({ quiet: 300, speaker: { volume: 35 } })
  assert.equal(loud.speaker.volumes, undefined)
})

test("a silent or overloaded mic does not turn the speaker up", () => {
  for (const error of ["silent", "clipped", "rate"])
    assert.equal(calibrated({ sweep: () => ({ ok: false, error, text: "" }) }).speaker.volumes, undefined)
})

test("a volume the user set: used as it is, within the limits, and back at the end", () => {
  const t = calibrated({ settings: { calibration: { volume: 44 } } })
  assert.equal(t.tune().failure, null)
  assert.deepEqual(t.speaker.volumes, [44, 30])
  assert.deepEqual(sweptAt(t), [44])
  assert.deepEqual(calibrated({ settings: { limitMax: 40, calibration: { volume: 44 } } }).speaker.volumes, [40, 30])
  assert.equal(calibrated({ settings: { calibration: { volume: 30 } } }).speaker.volumes, undefined)
  // Too quiet is the user's to change.
  const quiet = calibrated({ quiet: 50, settings: { calibration: { volume: 44 } } })
  assert.deepEqual(quiet.speaker.volumes, [44, 30])
  assert.deepEqual(errorText(quiet.tune().failure), { key: "tune.error.quiet", args: [] })
})

for (const [what, stop] of [["stop", E.UI_TUNE_CANCEL], ["closing the window", E.UI_EQ_CLOSE]]) {
  test(what + " at any moment puts the volume back, with the EQ", () => {
    for (let at = 8000; at < 90000; at += 3700) {
      const t = setup({ quiet: 40, speaker: { eq: { trebleAmount: 1.25 } }, assumptions: { leaveSeconds: 5 } })
      t.send(E.UI_TUNE_CALIBRATE)
      t.wait(at)
      t.send(stop)
      t.wait(8000)
      assert.deepEqual([t.speaker.volume, t.speaker.eq.trebleAmount, t.tune().restore], [30, 1.25, null], "at " + at)
    }
  })
}

test("stop while the volume is on its way: the user's still wins", () => {
  for (let at = 20000; at < 40000; at += 110) {
    const t = setup({ quiet: 40, speaker: { replyMs: 90 } })
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(at)
    t.send(E.UI_TUNE_CANCEL)
    t.wait(5000)
    assert.equal(t.speaker.volume, 30, "stopped at " + at)
  }
})

test("the shell died: the next start puts the volume back, also when the EQ was not touched yet", () => {
  for (const at of [38000, 150000]) {
    const a = setup({ quiet: 40, speaker: { eq: { trebleAmount: 1.25 } } })
    a.send(E.UI_TUNE_CALIBRATE)
    a.wait(at)
    assert.ok(a.speaker.volume > 30)
    const b = setup({ speaker: { eq: Object.assign({}, a.speaker.eq), volume: a.speaker.volume }, saved: a.saved.tune })
    b.wait(4000)
    assert.deepEqual([b.speaker.volume, b.speaker.eq.trebleAmount], [30, 1.25])
    assert.equal(JSON.parse(b.saved.tune).restore, null)
    assert.equal(notices(b)[0].body.key, "tune.restored")
    // Turned to something else since: that stays.
    const c = setup({ speaker: { eq: Object.assign({}, a.speaker.eq), volume: 21 }, saved: a.saved.tune })
    c.wait(4000)
    assert.equal(c.speaker.volume, 21)
    assert.equal(c.tune().restore, null)
  }
})

test("the speaker goes away while it is turned up: its volume is put back when it returns", () => {
  const t = setup({ quiet: 40 })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(120000)
  t.speaker.down = true
  t.wait(5 * MINUTE)
  assert.equal(t.speaker.volume, 50)
  t.speaker.down = false
  t.wait(MINUTE)
  assert.equal(t.speaker.volume, 30)
  assert.equal(t.tune().restore, null)
})

test("someone turns the volume during the level check: it stops at once, and theirs stays", () => {
  const t = calibrated({ quiet: 40, sweep: (c, api) => {
    if (c.n === 4) { api.speaker.volume = 12; api.speaker.push("player:volume", { type: "i32_", i32_: 12 }) }
  } })
  assert.equal(t.tune().failure.error, "volume")
  assert.equal(t.sweeps.length, 5)
  assert.equal(t.speaker.volume, 12)
  assert.equal(t.tune().restore, null)
})

test("a speaker that does not take the volume", () => {
  const t = calibrated({ quiet: 40, speaker: { stuckVolume: true } })
  assert.deepEqual(errorText(t.tune().failure), { key: "tune.error.volumeSet", args: ["35"] })
  assert.equal(t.tune().restore, null)
})

test("measure once goes to the volume of the calibration, so the two can be compared", () => {
  const t = calibrated({ quiet: 40 })
  const results = t.tune().session.results.length
  t.speaker.volume = 25
  t.speaker.push("player:volume", { type: "i32_", i32_: 25 })
  t.wait(200)
  t.speaker.volumes = []
  t.send(E.UI_TUNE_MEASURE)
  t.wait(2 * MINUTE)
  assert.deepEqual(t.speaker.volumes, [50, 25])
  assert.equal(t.tune().session.results.length, results + 1)
})

test("the automatic volume works where every change must be signed", () => {
  const t = calibrated({ quiet: 40, speaker: { signed: "all" } })
  assert.equal(t.tune().failure, null)
  assert.deepEqual(t.speaker.volumes, [35, 40, 45, 50, 30])
})

test("the window shows the volume setting, and the volume in the level check", () => {
  const t = setup({ quiet: 40, settings: { limitMax: 55 } })
  const shown = () => sel.views(t.state(), {}).eq.tune
  assert.deepEqual(shown().volume, { auto: true, value: 30, from: 0, to: 55, hint: { key: "tune.volumeAutoHint", args: [55] } })
  t.send(E.UI_SETTINGS_CHANGED, { patch: { calibration: { volume: 41 } } })
  assert.deepEqual([shown().volume.auto, shown().volume.value], [false, 41])
  t.send(E.UI_SETTINGS_CHANGED, { patch: { calibration: { volume: -1 } } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(32000)
  assert.equal(shown().run.phase, "level")
  assert.equal(shown().run.volume.key, "tune.volumeNow")
  assert.ok(shown().run.volume.args[0] > 30)
})

// ------------------------------------------------------------ every input

test("a calibration's result goes to every input at the end, and no test setting does", () => {
  const inputs = () => ({ usb: { profileId: "e1", profileName: "Expert", deskMode: true, deskModeSetting: -8 }, tv: { profileId: "c1", profileName: "Cinema", trebleAmount: -2 } })
  const t = setup({ speaker: { eq: { profileId: "e1", profileName: "Expert", deskMode: true, deskModeSetting: -8 }, inputs: inputs() } })
  t.send(E.UI_TUNE_CALIBRATE)
  while (t.tune().run) { t.wait(1000); if (t.tune().run) assert.equal(t.speaker.inputWrites, undefined) }
  t.wait(5000)
  assert.deepEqual(t.speaker.inputWrites, ["tv"])
  assert.deepEqual(tuned(t.speaker.inputs.tv), tuned(t.speaker.eq))
  assert.notDeepEqual(tuned(t.speaker.eq), { desk: -8, wall: 0, treble: 0, bass: "standard" })
  // The calibrated one, and what HDMI had.
  // What HDMI had is not lost: KEF Connect's own profile is remembered whole.
  assert.deepEqual(t.state().profiles.list.map((p) => p.name.replace(/\d.*/, "")), ["Calibrated "])
  assert.ok(t.state().profiles.kefConnect.some((p) => p.name === "Cinema"))
  // Stopped, or only measured: nothing.
  for (const [start, stop] of [[E.UI_TUNE_CALIBRATE, true], [E.UI_TUNE_MEASURE, false]]) {
    const u = setup({ speaker: { inputs: inputs() } })
    u.send(start)
    u.wait(100000)
    if (stop) u.send(E.UI_TUNE_CANCEL)
    u.wait(20000)
    assert.equal(u.speaker.inputWrites, undefined)
  }
})
