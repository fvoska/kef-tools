// What the EQ window shows of a measurement, and that every text it can ask
// for exists.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const curves = require("../../core/tune/curves.js")
const fit = require("../../core/tune/fit.js")
const view = require("../../core/tune/view.js")
const { eqView } = require("../../core/eq/view.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { plainEq } = require("../helpers/fake-speaker.js")
const { room, position } = require("../helpers/room.js")
const profile = require("../../core/eq/profile.js")

const strings = JSON.parse(fs.readFileSync(path.join(__dirname, "../../i18n/en.json"), "utf8"))
const values = (eq) => profile.decode({ type: "kefEqProfileV2", kefEqProfileV2: Object.assign(plainEq(), eq) }).values

function measured(eq, results) {
  const v = values(eq)
  const p = position(room())
  const fixed = {}
  for (const k in v) if (!/^(desk|wall)Mode|treble|bassExt/.test(k)) fixed[k] = v[k]
  return { at: 1e12, name: "KEF", input: "usb", volume: 30, level: -20, cal: "x.txt", target: { id: "harman", name: "" }, original: v, fixed,
    positions: [p], moved: 0.1, results: results || [{ kind: "neutral", levels: fit.NEUTRAL, db: p.neutral, predicted: null, rms: 3 }], best: 0 }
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

test("without a measurement there is no chart, and the controls work", () => {
  const v = eqView(state())
  assert.equal(v.chart, null)
  assert.deepEqual(v.effects, [])
  assert.equal(v.groups.length, 3)
  assert.equal(v.tune.canStart, true)
})

test("the prediction follows the controls; a swept EQ shows what was measured", () => {
  const s = measured({})
  const at = (eq) => eqView(state(eq, s)).chart
  assert.deepEqual(at({}).series.map((x) => x.id), ["before"])
  const moved = at({ trebleAmount: 2 })
  assert.deepEqual(moved.series.map((x) => x.id), ["before", "predicted"])
  assert.equal(moved.now.measured, false)
  assert.notEqual(at({ trebleAmount: -2 }).now.rms, moved.now.rms)
  s.results.push({ kind: "now", levels: Object.assign({}, fit.NEUTRAL, { treble: 2 }), db: curves.zeros(), predicted: curves.zeros(), rms: 1 })
  assert.deepEqual(at({ trebleAmount: 2 }).series.map((x) => x.id), ["before", "predicted", "measured"])
  assert.equal(at({ trebleAmount: 2 }).now.measured, true)
})

test("another sub setting than at the measurement: nothing is predicted, and it says so", () => {
  const c = eqView(state({ subwooferGain: 6, trebleAmount: 1 }, measured({}))).chart
  assert.deepEqual(c.series.map((x) => x.id), ["before"])
  assert.equal(c.fixedChanged, true)
  assert.equal(c.now, null)
})

test("the curves are drawn at the target's level, inside the axis", () => {
  const s = measured({})
  s.positions[0].neutral = s.positions[0].neutral.map((v) => v - 60)
  s.results[0].db = s.positions[0].neutral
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
  assert.ok(e.every((x) => x.y === e[0].y || JSON.stringify(x.y) === JSON.stringify(e[0].y)))
})

test("the text copy has every curve", () => {
  const rows = view.chartText(state({}, measured({})), values({ trebleAmount: 1 })).trim().split("\n")
  assert.equal(rows.length, 243)
  assert.equal(rows[2], "Hz\ttarget\tbefore\tpredicted\tdesk -5\tdesk -10\twall -5\twall -10\ttreble -3\ttreble 3\tbass less\tbass extra")
  assert.equal(rows[3].split("\t").length, 12)
})

test("a run hides the controls and says what it does", () => {
  let s = state({}, measured({}))
  s = reduce(s, { type: E.TUNE_STARTED, kind: "calibrate" })
  s = reduce(s, { type: E.TUNE_PROGRESS, run: { phase: "sweep", step: 5, total: 22, channel: "left", what: { kind: "axis", axis: "desk", level: -5 } } })
  const v = eqView(s)
  assert.deepEqual(v.groups, [])
  assert.equal(v.tune.canStart, false)
  assert.equal(v.tune.run.fraction, 5 / 22)
  assert.deepEqual(v.tune.run.detail, { key: "tune.what.axis", args: [{ key: "eq.desk", args: [] }, { text: "−5.0 dB" }] })
  assert.deepEqual(v.tune.run.left, { key: "tune.left", args: [2] })
})

test("every text the window and the notifications ask for exists", () => {
  const files = ["core/eq/view.js", "core/eq/controls.js", "core/tune/view.js", "core/effects/tune.js", "EqWindow.qml", "Panel.qml"]
  const wanted = new Set()
  for (const f of files) {
    const p = path.join(__dirname, "../..", f)
    if (!fs.existsSync(p)) continue
    for (const m of fs.readFileSync(p, "utf8").matchAll(/\bt\("([a-z][\w.]*\w)"/gi)) wanted.add(m[1])
  }
  for (const e in view.ERRORS) wanted.add("tune.error." + e)
  for (const p of ["ready", "level", "countdown", "sweep", "verify", "restore", "measure"]) wanted.add("tune.phase." + p)
  for (const p of ["ready", "level", "countdown", "restore"]) wanted.add("tune.hint." + p)
  for (const p of ["before", "neutral", "again", "axis", "suggestion", "now"]) wanted.add("tune.what." + p)
  for (const c of require("../../core/eq/controls.js").CONTROLS) wanted.add("eq." + c.id)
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
  const c = require("../helpers/calibration.js").runCalibration({ speaker: { eq: { trebleAmount: 2 } } })
  let s = state(c.eq)
  s = reduce(s, { type: E.TUNE_LOADED, text: c.tune })
  s = reduce(s, { type: E.PROFILES_READ, text: c.profiles })
  collect(eqView(s))
  s = reduce(s, { type: E.TUNE_STARTED, kind: "calibrate" })
  for (const phase of ["ready", "level", "countdown", "sweep", "verify", "restore"]) {
    for (const retry of [0, 2]) {
      s = reduce(s, { type: E.TUNE_PROGRESS, run: { phase, retry, left: 5, step: 3, total: 24, channel: "left", what: { kind: "axis", axis: "bass", level: "less" } } })
      collect(eqView(s))
    }
  }
  assert.ok(seen.length > 60)
  const places = (key) => new Set((strings[key] || "").match(/%\d/g) || []).size
  assert.deepEqual([...new Set(seen.filter((x) => places(x.key) !== x.args.length).map((x) => x.key))], [])
})
