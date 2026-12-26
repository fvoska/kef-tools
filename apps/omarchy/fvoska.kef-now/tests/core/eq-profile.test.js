const test = require("node:test")
const assert = require("node:assert/strict")
const profile = require("../../core/eq/profile.js")
const controls = require("../../core/eq/controls.js")
const assumptions = require("../../core/assumptions.js")

const v2 = () => ({
  type: "kefEqProfileV2",
  kefEqProfileV2: {
    profileName: "Desk", profileId: "abc", isExpertMode: true, deskMode: true, deskModeSetting: -3,
    wallMode: false, wallModeSetting: -2.5, trebleAmount: 0.25, bassExtension: "standard", phaseCorrection: true,
    balance: 0, highPassMode: true, highPassModeFreq: 67.5, subOutLPFreq: 47.5, subwooferGain: -1,
    subwooferPolarity: "normal", subwooferOut: true, soundProfile: "default", somethingNew: { a: 1 }
  }
})
const v1 = () => ({
  type: "kefEqProfile",
  kefEqProfile: {
    profileName: "", profileId: "", isExpertMode: false, extraTop: 7,
    dspInfo: { deskMode: true, deskModeSetting: 14, wallMode: false, wallModeSetting: 20, trebleAmount: 12,
      bassExtension: "extra", phaseCorrection: true, balance: 30, highPassMode: false, highPassModeFreq: 9,
      subOutLPFreq: 8, subwooferGain: 10, subwooferPolarity: "normal", unknownDsp: true }
  }
})
const ranges = () => assumptions.defaults().eqRanges

test("v2: values are read as they are", () => {
  const p = profile.decode(v2())
  assert.equal(p.version, 2)
  assert.equal(p.values.deskModeSetting, -3)
  assert.equal(p.values.subOutLPFreq, 47.5)
  assert.equal(p.values.subwooferOut, true)
})

test("v2: a write changes only the touched field and keeps unknown ones", () => {
  const want = v2()
  want.kefEqProfileV2.trebleAmount = 1.5
  assert.deepEqual(profile.encode(profile.decode(v2()), { trebleAmount: 1.5 }), want)
})

test("v1: list positions are dB and Hz, both ways, and unknown fields stay", () => {
  const p = profile.decode(v1())
  assert.equal(p.version, 1)
  assert.equal(p.values.deskModeSetting, -3)
  assert.equal(p.values.trebleAmount, 1)
  assert.equal(p.values.highPassModeFreq, 95)
  assert.equal(p.values.subOutLPFreq, 80)
  assert.equal("subwooferOut" in p.values, false)
  const want = v1()
  want.kefEqProfile.dspInfo.trebleAmount = 16
  want.kefEqProfile.dspInfo.wallMode = true
  assert.deepEqual(profile.encode(p, { trebleAmount: 3, wallMode: true, subwooferOut: false }), want)
})

test("anything that is not an EQ block is null", () => {
  for (const x of [null, 1, [], {}, { type: "i32_", i32_: 3 }, { type: "a", a: {} }, { type: "a", a: { dspInfo: {} } }])
    assert.equal(profile.decode(x), null)
})

test("a field of the wrong type is not shown and not written", () => {
  const e = v2()
  e.kefEqProfileV2.trebleAmount = "loud"
  const p = profile.decode(e)
  assert.equal("trebleAmount" in p.values, false)
  assert.equal(profile.encode(p, { trebleAmount: 1 }).kefEqProfileV2.trebleAmount, "loud")
})

test("missing null fields are added only when asked for", () => {
  const p = profile.decode(v2())
  assert.equal("isCalibrated" in profile.encode(p, {}).kefEqProfileV2, false)
  assert.equal(profile.encode(p, {}, ["isCalibrated"]).kefEqProfileV2.isCalibrated, null)
})

test("dB fields get a decimal point, others do not", () => {
  const json = JSON.stringify({ trebleAmount: 1, deskModeSetting: -3, wallModeSetting: -2.5, balance: 2, subwooferGain: 0 })
  assert.equal(profile.withDecimals(json, assumptions.defaults().eqDecimalFields),
    '{"trebleAmount":1.0,"deskModeSetting":-3.0,"wallModeSetting":-2.5,"balance":2,"subwooferGain":0.0}')
  assert.equal(profile.withDecimals(json, []), json)
})

test("diff and has compare numbers with a tolerance", () => {
  assert.deepEqual(profile.diff({ a: 0.1 + 0.2, b: true }, { a: 0.3, b: false, c: 1 }), { b: false })
  assert.equal(profile.has({ a: 0.30000000004 }, { a: 0.3 }), true)
})

test("ranges come from the speaker's rows; a broken row is skipped", () => {
  const rows = [
    { name: "trebleAmount", descriptor: { format: "range", range: { min: -2, max: 2, step: 0.5 } } },
    { name: "balance", descriptor: { range: { min: 3, max: 1 } } },
    { name: "other", descriptor: { range: { min: 0, max: 1 } } }, null, 5
  ]
  assert.deepEqual(profile.parseRanges({ rows: rows }), { trebleAmount: [-2, 2, 0.5] })
  assert.deepEqual(profile.parseRanges("x"), {})
})

test("clean keeps values in range and on their step; preset frequencies pass", () => {
  const values = profile.decode(v2()).values
  assert.deepEqual(
    controls.clean({ trebleAmount: 9, deskModeSetting: -3.3, subOutLPFreq: 47.5, nope: 1, wallMode: "yes" }, values, ranges()),
    { trebleAmount: 3, deskModeSetting: -3.5, subOutLPFreq: 47.5 })
})

test("rows: only what the speaker has, grouped, with an unknown choice shown as it is", () => {
  const e = v1()
  e.kefEqProfile.dspInfo.bassExtension = "mega"
  const groups = controls.rows(profile.decode(e).values, ranges(), null)
  assert.deepEqual(groups.map((g) => g.group), ["placement", "tone", "sub"])
  const sub = groups[2].rows.map((r) => r.id)
  assert.equal(sub.includes("subOut"), false)
  const bass = groups[1].rows.find((r) => r.id === "bass")
  assert.deepEqual(bass.options[3], { value: "mega", label: { text: "mega" } })
  const desk = groups[0].rows[0]
  assert.deepEqual([desk.on, desk.onField, desk.text, desk.from, desk.to], [true, "deskMode", "−3.0 dB", -10, 0])
})

test("axis levels and EQ values are the same thing both ways", () => {
  for (const [axis, level] of [["desk", -5], ["wall", 0], ["treble", 1.25], ["bass", "extra"]])
    assert.equal(controls.axisLevel(axis, controls.axisValues(axis, level)), level)
  assert.deepEqual(controls.neutral(), { deskMode: false, wallMode: false, trebleAmount: 0, bassExtension: "standard" })
})

test("assumptions: every entry says what it is, why it is a guess and how to tell", () => {
  for (const [name, a] of Object.entries(assumptions.list)) {
    assert.deepEqual(Object.keys(a), ["value", "what", "unsure", "tell"], name)
    for (const k of ["what", "unsure", "tell"]) assert.ok(a[k].length > 10, name + "." + k)
  }
})

test("assumptions: every entry is used somewhere: changing one that is not would do nothing", () => {
  const fs = require("node:fs")
  const path = require("node:path")
  const root = path.join(__dirname, "../..")
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  const code = files(path.join(root, "core")).concat(path.join(root, "bin/kef-now-measure")).map((f) => fs.readFileSync(f, "utf8")).join("\n")
  assert.deepEqual(Object.keys(assumptions.list).filter((name) => !new RegExp("\\b" + name + "\\b").test(code)), [])
})

test("assumptions: the user's file overrides by name; bad entries keep the default and are named", () => {
  const r = assumptions.merge(JSON.stringify({
    eqSettleMs: 500, micMatch: 3, nonsense: 1, testLevels: { desk: [-2, -4] }, eqNullFields: ["isCalibrated"], fitRangeHz: ["a"]
  }))
  assert.equal(r.values.eqSettleMs, 500)
  assert.equal(r.values.micMatch, "umik")
  assert.deepEqual(r.values.testLevels.desk, [-2, -4])
  assert.deepEqual(r.values.testLevels.wall, [-5, -10])
  assert.deepEqual(r.values.eqNullFields, ["isCalibrated"])
  assert.deepEqual(r.values.fitRangeHz, [35, 16000])
  assert.deepEqual(r.changed.sort(), ["eqNullFields", "eqSettleMs", "testLevels"])
  assert.equal(r.problems.length, 3)
  assert.equal(assumptions.merge("{oops").problems.length, 1)
  assert.deepEqual(assumptions.merge("[]").values, assumptions.defaults())
})
