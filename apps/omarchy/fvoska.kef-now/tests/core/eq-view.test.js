// What the EQ window shows of a measurement, and that every text it can ask
// for exists.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const curves = require("../../core/tune/curves.js")
const fit = require("../../core/tune/fit.js")
const view = require("../../core/tune/view.js")
const session = require("../../core/tune/session.js")
const { eqView, liveView } = require("../../core/eq/view.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { plainEq } = require("../helpers/fake-speaker.js")
const { room, position } = require("../helpers/room.js")
const profile = require("../../core/eq/profile.js")

const strings = JSON.parse(fs.readFileSync(path.join(__dirname, "../../i18n/en.json"), "utf8"))
const values = (eq) => profile.decode({ type: "kefEqProfileV2", kefEqProfileV2: Object.assign(plainEq(), eq) }).values

const result = (kind, levels, db, predicted, eq, more) => Object.assign({ kind, axis: "", level: null, levels, values: {}, fixed: session.fixedOf(values(eq)), db, predicted, rms: 3 }, more)
function measured(eq) {
  const v = values(eq)
  const p = position(room())
  const axes = ["desk", "wall", "treble", "bass"].flatMap((axis) => p.effects[axis].map((e) =>
    result("axis", Object.assign({}, fit.NEUTRAL, { [axis]: e.level }), curves.add(p.neutral, e.db), null, eq, { axis, level: e.level })))
  return { at: 1e12, name: "KEF", input: "usb", volume: 30, level: -20, cal: "x.txt", target: { id: "harman", name: "" }, original: v,
    fixed: session.fixedOf(v), positions: [p], moved: 0.1, sub: null, results: [result("neutral", fit.NEUTRAL, p.neutral, null, eq)].concat(axes), best: 0 }
}
function state(eq, session) {
  const send = (s, e) => reduce(s, e)
  let s = send(initialState(), { type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  s = send(s, { type: E.SPEAKER_CONNECTING, generation: 1 })
  s = send(s, { type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q" })
  s = send(s, { type: E.UI_EQ_OPEN })
  s = send(s, { type: E.EQ_READ, profile: profile.decode({ type: "kefEqProfileV2", kefEqProfileV2: Object.assign(plainEq(), eq) }) })
  return session ? send(s, { type: E.TUNE_SESSION, session }) : s
}

test("without a measurement: no chart, the controls, and what each setting typically does", () => {
  const v = eqView(state())
  assert.equal(v.chart, null)
  assert.deepEqual(v.sweeps.rows, [])
  assert.deepEqual(v.effects.map((e) => [e.id, e.measured, e.series.length]), [["desk", false, 2], ["wall", false, 2], ["treble", false, 2], ["bass", false, 2]])
  assert.equal(v.effects[0].about.key, "eq.about.desk")
  assert.ok(v.groups.every((g) => g.rows.every((r) => r.about.key === "eq.about." + r.id && r.here === null)))
  assert.equal(v.groups.length, 3)
  assert.equal(v.tune.canStart, true)
})

test("the prediction follows the controls; a swept EQ shows what was measured", () => {
  const s = measured({})
  const at = (eq) => eqView(state(eq, s)).chart
  assert.deepEqual(at({}).series.map((x) => x.id), ["before"])
  const moved = at({ trebleAmount: 2 })
  assert.deepEqual(moved.series.map((x) => x.id), ["before", "predicted"])
  assert.equal(moved.now.label.key, "chart.predicted")
  assert.notEqual(at({ trebleAmount: -2 }).now.rms, moved.now.rms)
  s.results.push(result("now", Object.assign({}, fit.NEUTRAL, { treble: 2 }), curves.zeros(), curves.zeros(), {}))
  assert.deepEqual(at({ trebleAmount: 2 }).series.map((x) => x.id), ["before", "predicted", "measured"])
  assert.equal(at({ trebleAmount: 2 }).now.label.key, "chart.measured")
  // A level that was swept on its own is measured too.
  assert.equal(at({ trebleAmount: 3 }).now.label.key, "chart.measured")
})

test("after one sweep only, moving a control gives a rough prediction, named as such", () => {
  const s = measured({})
  s.positions = [Object.assign({}, s.positions[0], { effects: {} })]
  s.results = [result("now", fit.NEUTRAL, s.positions[0].neutral, null, {})]
  const v = eqView(state({ trebleAmount: 3 }, s)).chart
  assert.deepEqual([v.rough, v.now.label.key], [true, "chart.rough"])
  const lift = (c) => c.series[1].db[220] - c.series[0].db[220]
  assert.ok(lift(v) > 1 && lift(v) < 3.2)
})

test("a prediction that was far off is pointed out", () => {
  const s = measured({})
  const off = (db) => {
    s.results = [s.results[0], result("now", Object.assign({}, fit.NEUTRAL, { treble: 2 }), curves.FREQS.map((f) => (f > 1000 ? db : 0)), curves.zeros(), {})]
    return eqView(state({ trebleAmount: 2 }, s)).chart.missBig
  }
  assert.deepEqual([off(1), off(8)], [false, true])
})

test("another crossover than at the measurement: nothing is predicted, and it says so", () => {
  const c = eqView(state({ subOutLPFreq: 90, trebleAmount: 1 }, measured({}))).chart
  assert.deepEqual(c.series.map((x) => x.id), ["before"])
  assert.equal(c.fixedChanged, true)
  assert.equal(c.now, null)
})

test("the curves are drawn at the target's level, inside the axis", () => {
  const s = measured({})
  s.positions[0].neutral = s.positions[0].neutral.map((v) => v - 60)
  s.results = [Object.assign({}, s.results[0], { db: s.positions[0].neutral })]
  const c = eqView(state({}, s)).chart
  const at1k = Math.round(24 * Math.log2(50))
  assert.ok(Math.abs(c.series[0].db[at1k]) < 8, String(c.series[0].db[at1k]))
  assert.ok(c.y.from >= -40 && c.y.to <= 30 && c.y.from % c.y.step === 0)
})

test("one small chart per setting, with the swept levels named", () => {
  const e = eqView(state({}, measured({}))).effects
  assert.deepEqual(e.map((x) => x.id), ["desk", "wall", "treble", "bass"])
  assert.deepEqual(e[0].series.map((x) => x.label.text), ["−5.0 dB", "−10.0 dB"])
  assert.deepEqual(e[3].series.map((x) => x.label.key), ["eq.bassExtension.less", "eq.bassExtension.extra"])
  assert.ok(e.every((x) => JSON.stringify(x.y) === JSON.stringify(e[0].y)))
  // Over what it typically does, at the same levels, and where it is strongest here.
  assert.ok(e.every((x) => x.measured && x.typical.length === x.series.length))
  assert.deepEqual([e[0].strongest[1].key, e[0].strongest[1].args[0].text], ["tune.strongest", "−10.0 dB"])
  assert.ok(Math.abs(parseFloat(e[0].strongest[1].args[2].text) - 170) < 12)
})

test("the controls say what they do here at their level", () => {
  const v = eqView(state({ deskMode: true, deskModeSetting: -5, trebleAmount: 0 }, measured({})))
  const row = (id) => v.groups.flatMap((g) => g.rows).find((r) => r.id === id)
  assert.equal(row("desk").here.key, "eq.here")
  assert.equal(row("treble").here, null)
  assert.equal(row("balance").here, null)
})

test("all sweeps: the closest to the target first; one can be picked to look at", () => {
  let s = state({ trebleAmount: 3 }, measured({}))
  let v = eqView(s).sweeps
  assert.equal(v.rows.length, 9)
  assert.deepEqual(v.rows.map((r) => r.rms), v.rows.map((r) => r.rms).sort((a, b) => a - b))
  assert.equal(v.rows.filter((r) => r.now).length, 1)
  assert.deepEqual(v.rows.find((r) => r.now).label.args[1], { text: "+3.0 dB" })
  assert.equal(v.rows.find((r) => r.chosen).id, 0)
  s = reduce(s, { type: E.UI_TUNE_SELECT, id: 4 })
  v = eqView(s).sweeps
  assert.equal(v.rows.find((r) => r.chosen).id, 4)
  assert.deepEqual(v.chosen.series.map((x) => x.id), ["before", "measured"])
  assert.equal(reduce(s, { type: E.UI_TUNE_SELECT, id: 99 }), s)
})

test("the text copy has every sweep", () => {
  const rows = view.chartText(state({}, measured({})), values({ trebleAmount: 1 })).trim().split("\n")
  const table = rows.filter((r) => r[0] !== "#")
  assert.equal(table.length, 241)
  assert.equal(table[0], "Hz\ttarget\tbefore\tpredicted\tneutral\taxis desk -5\taxis desk -10\taxis wall -5\taxis wall -10\taxis treble -3\taxis treble 3\taxis bass less\taxis bass extra")
  assert.ok(table.every((r) => r.split("\t").length === 13))
})

test("a run hides the controls and says what it does", () => {
  let s = state({}, measured({}))
  s = reduce(s, { type: E.TUNE_STARTED, kind: "calibrate" })
  s = reduce(s, { type: E.TUNE_PROGRESS, run: { phase: "sweep", step: 5, total: 22, channel: "left", part: 0, parts: [{ what: { kind: "axis", axis: "desk", level: -5 }, done: false, rms: null }] } })
  const v = eqView(s)
  assert.deepEqual(v.groups, [])
  assert.equal(v.tune.canStart, false)
  assert.equal(v.tune.run.fraction, 5 / 22)
  assert.deepEqual(v.tune.run.detail, { key: "tune.what.axis", args: [{ key: "eq.desk", args: [] }, { text: "−5.0 dB" }] })
  assert.deepEqual(v.tune.run.timeLeft, { key: "tune.left", args: [2] })
  assert.equal(v.chart, null)
})

test("every text the window and the notifications ask for exists", () => {
  const files = ["core/eq/view.js", "core/eq/controls.js", "core/tune/view.js", "core/effects/tune.js", "core/cli.js", "EqWindow.qml", "Panel.qml"]
  const wanted = new Set()
  for (const f of files) {
    const p = path.join(__dirname, "../..", f)
    if (!fs.existsSync(p)) continue
    for (const m of fs.readFileSync(p, "utf8").matchAll(/\bt\("([a-z][\w.]*\w)"/gi)) wanted.add(m[1])
  }
  for (const e in view.ERRORS) wanted.add("tune.error." + e)
  for (const p of ["ready", "fans", "level", "countdown", "sweep", "verify", "restore", "measure"]) wanted.add("tune.phase." + p)
  for (const p of ["ready", "fans", "level", "countdown", "restore"]) wanted.add("tune.hint." + p)
  for (const p of ["before", "neutral", "again", "axis", "suggestion", "now", "sub", "subFull"]) wanted.add("tune.what." + p)
  for (const p of ["left", "right", "both"]) wanted.add("tune.channel." + p)
  for (const p of ["on", "off"]) wanted.add("cli." + p)
  for (const c of require("../../core/eq/controls.js").CONTROLS) { wanted.add("eq." + c.id); wanted.add("eq.about." + c.id) }
  for (const n of [0, 1, 2]) wanted.add("eq.subwooferCount." + n)
  for (const f in profile.CHOICES) for (const c of profile.CHOICES[f]) wanted.add("eq." + f + "." + c)
  assert.deepEqual([...wanted].filter((k) => !(k in strings)), [])
})

test("a text gets as many arguments as it has places for", () => {
  const seen = []
  const collect = (x) => {
    if (!x || typeof x !== "object") return
    if (typeof x.key === "string" && Array.isArray(x.args)) seen.push(x)
    Object.values(x).forEach(collect)
  }
  for (const error in view.ERRORS) collect(view.errorText({ error, text: "details" }))
  collect(view.errorText({ error: "odd", text: "" }))
  const c = require("../helpers/calibration.js").runCalibration({ speaker: { eq: { trebleAmount: 2, subwooferCount: 1 } }, room: { seed: 2, sub: { knob: 0, ms: 4 } } })
  let s = state(c.eq)
  s = reduce(s, { type: E.TUNE_LOADED, text: c.tune })
  s = reduce(s, { type: E.PROFILES_READ, text: c.profiles })
  collect(eqView(s))
  s = reduce(s, { type: E.TUNE_STARTED, kind: "calibrate" })
  for (const phase of ["ready", "fans", "level", "countdown", "sweep", "verify", "restore"]) {
    for (const retry of [0, 2]) {
      s = reduce(s, { type: E.TUNE_PROGRESS, run: { phase, retry, left: 5, step: 3, total: 24, channel: "left", part: 0,
        parts: [{ what: { kind: "axis", axis: "bass", level: "less" }, done: false, rms: null }, { what: { kind: "sub", high: 0, low: 50 }, done: false, rms: null }] } })
      collect(eqView(s))
      collect(liveView(s))
    }
  }
  assert.ok(seen.length > 60)
  const places = (key) => new Set((strings[key] || "").match(/%\d/g) || []).size
  assert.deepEqual([...new Set(seen.filter((x) => places(x.key) !== x.args.length).map((x) => x.key))], [])
})
