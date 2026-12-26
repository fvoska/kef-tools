// The subwoofer: telling the speakers and the sub apart from loudness alone,
// KEF's presets, and the controls.
const test = require("node:test")
const assert = require("node:assert/strict")
const curves = require("../../core/tune/curves.js")
const sub = require("../../core/tune/sub.js")
const plan = require("../../core/tune/plan.js")
const controls = require("../../core/eq/controls.js")
const presets = require("../../core/eq/sub-presets.js")
const A = require("../../core/assumptions.js").defaults()

const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, (what || "") + " " + a + " is not near " + b)
const LSX = "SP4077"

// Two waves with a level and a phase that change with frequency.
// low: where the sub stops.
function waves(knob, low) {
  const m = curves.FREQS.map((f) => ({ a: Math.pow(10, -2.5) / Math.sqrt(1 + Math.pow(70 / f, 8)), p: Math.sin(f / 90) }))
  const s = curves.FREQS.map((f) => ({ a: Math.pow(10, -2.5 + (knob || 0) / 20) / Math.sqrt(1 + Math.pow(f / (low || 70), 8)) / Math.sqrt(1 + Math.pow(30 / f, 6)), p: 2.4 - f / 60 }))
  return (gain, inverted) => curves.FREQS.map((f, k) => {
    const g = Math.pow(10, gain / 20) * (inverted ? -1 : 1)
    const re = m[k].a * Math.cos(m[k].p) + g * s[k].a * Math.cos(s[k].p)
    const im = m[k].a * Math.sin(m[k].p) + g * s[k].a * Math.sin(s[k].p)
    return Math.round(1000 * Math.log10(re * re + im * im)) / 100
  })
}

test("three sweeps tell the sum for every sub level and both polarities", () => {
  const hear = waves()
  const parts = sub.split(hear(0, false), hear(0, true), hear(6, false), 6)
  for (const [gain, inverted] of [[-10, false], [-4, true], [3, false], [10, true]]) {
    const real = hear(gain, inverted)
    const told = sub.join(parts, gain, inverted)
    curves.FREQS.forEach((f, k) => { if (f > 25 && f < 400 && real[k] > -62) near(told[k], real[k], 0.5, gain + (inverted ? " inverted" : "") + " at " + Math.round(f)) })
  }
})

test("noise cannot make it ask for the impossible", () => {
  const hear = waves()
  let x = 1
  const noisy = (c) => c.map((v) => { x = (x * 48271) % 2147483647; return v + (x / 2147483647 - 0.5) * 2 })
  const parts = sub.split(noisy(hear(0, false)), noisy(hear(0, true)), noisy(hear(6, false)), 6)
  for (const inverted of [false, true]) assert.ok(sub.join(parts, 3, inverted).every((v) => isFinite(v) && v > -200 && v < 0))
})

test("the best crossover, polarity and level are found", () => {
  const at = { bass: curves.span(A.subFitHz.bass), anchor: curves.span(A.subFitHz.anchor) }
  const gains = Array.from({ length: 21 }, (_, i) => i - 10)
  const set = (hear) => ({ parts: sub.split(hear(0, false), hear(0, true), hear(6, false), 6) })
  const sets = [set(waves(-9, 45)), set(waves(-2, 70)), set(waves(4, 110))]
  // What the second one gives, inverted and at +5, is the target.
  const target = waves(-2, 70)(5, true)
  const best = sub.best(sets, target, { gains, base: 0, at, cap: 6 })
  assert.deepEqual([best.index, best.inverted, best.gain], [1, true, 5])
  near(best.rms, 0, 0.05)
})

test("a sub that is off is noticed", () => {
  const at = { bass: curves.span(A.subFitHz.bass), anchor: curves.span(A.subFitHz.anchor) }
  const parts = (knob) => { const h = waves(knob); return sub.split(h(0, false), h(0, true), h(6, false), 6) }
  assert.ok(sub.under(parts(0), at) < 15)
  assert.ok(sub.under(parts(-50), at) > 30)
})

test("the crossovers: the user's own first, no doubles, broken ones left out", () => {
  const mine = { highPassMode: true, highPassModeFreq: 80, subOutLPFreq: 70 }
  assert.deepEqual(plan.crossovers([[70, 60], [80, 70], [0, 50], "x", [90]], mine), [[80, 70], [70, 60], [0, 50]])
  assert.deepEqual(plan.crossoverValues([0, 50], true, 3, { highPassMode: true, highPassModeFreq: 1, subOutLPFreq: 1, subwooferGain: 0, subwooferPolarity: "normal" }),
    { highPassMode: false, subOutLPFreq: 50, subwooferGain: 3, subwooferPolarity: "inverted" })
})

test("KEF's presets: crossover and level for this speaker, one or two subs, cable or adapter", () => {
  const p = (preset, count, kw1) => { const v = presets.apply(preset, { subwooferCount: count, isKW1: kw1 }, LSX); return [v.highPassModeFreq, v.subOutLPFreq, v.subwooferGain, v.highPassMode] }
  assert.deepEqual(p("kc62", 1, false), [67.5, 47.5, -1, true])
  assert.deepEqual(p("kc62", 2, false), [67.5, 47.5, -7, true])
  assert.deepEqual(p("kc62", 1, true), [67.5, 47.5, 4, true])
  assert.deepEqual(p("other", 1, false), [65, 55, 0, true])
  assert.deepEqual(presets.apply("custom", {}, LSX), { subwooferPreset: "custom" })
  assert.equal(presets.apply("kc62", { subwooferCount: 1 }, "unknown").subwooferGain, 0)
})

test("one change by hand brings what KEF Connect brings", () => {
  const v = { subwooferCount: 0, subwooferOut: true, subwooferPreset: "custom", highPassMode: false, highPassModeFreq: 95, subOutLPFreq: 80, subwooferGain: 0, isKW1: false }
  assert.deepEqual(controls.follow({ subwooferCount: 1 }, v, LSX), { subwooferOut: true, subwooferCount: 1 })
  const one = Object.assign({}, v, { subwooferCount: 1 })
  assert.equal(controls.follow({ subwooferPreset: "kf92" }, one, LSX).subOutLPFreq, 55)
  const kf = Object.assign({}, one, controls.follow({ subwooferPreset: "kf92" }, one, LSX))
  assert.deepEqual(controls.follow({ subwooferGain: 2 }, kf, LSX), { subwooferPreset: "custom", subwooferGain: 2 })
  assert.equal(controls.follow({ subwooferCount: 2 }, kf, LSX).subwooferGain, -9)
  assert.deepEqual(controls.follow({ trebleAmount: 1 }, kf, LSX), { trebleAmount: 1 })
})

test("the sub's own controls show only with a sub", () => {
  const v = { subwooferCount: 0, subwooferOut: true, subwooferPreset: "custom", isKW1: false, subEnableStereo: false, subOutLPFreq: 80, subwooferGain: 0, subwooferPolarity: "normal", highPassMode: false, highPassModeFreq: 95 }
  const ids = (count) => controls.rows(Object.assign({}, v, { subwooferCount: count }), A.eqRanges, null)[0].rows.map((r) => r.id)
  assert.deepEqual(ids(0), ["subCount", "highPass"])
  assert.deepEqual(ids(1), ["subCount", "subPreset", "subAdapter", "sub", "subLowPass", "highPass", "subPolarity"])
  assert.ok(ids(2).includes("subStereo"))
})
