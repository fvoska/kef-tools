// The maths of calibration: averaging, scoring, prediction, the best combination.
const test = require("node:test")
const assert = require("node:assert/strict")
const curves = require("../../core/tune/curves.js")
const fit = require("../../core/tune/fit.js")
const plan = require("../../core/tune/plan.js")
const { room, position } = require("../helpers/room.js")
const A = require("../../core/assumptions.js").defaults()

const flat = curves.zeros()
const options = (over) => Object.assign({ target: flat, range: [35, 16000], cap: 6, within: 0, ranges: A.eqRanges }, over)
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, a + " is not near " + b)

test("the frequencies are 24 per octave from 20 Hz", () => {
  assert.equal(curves.FREQS.length, 240)
  near(curves.FREQS[24], 40, 1e-9)
  assert.ok(curves.FREQS[239] < 20000)
})

test("two channels are averaged by power: a hole in one costs 3 dB, not half its depth", () => {
  const hole = flat.map(() => -40)
  near(curves.average([flat, hole])[100], -3, 0.02)
})

test("points are read on a logarithmic axis and stay flat beyond the ends", () => {
  const c = curves.fromPoints([[200, 0], [20000, -6]])
  assert.equal(c[0], 0)
  near(c[Math.round(24 * Math.log2(100))], -3, 0.05)
})

test("the score ignores the level and does not let a deep dip count for more than the cap", () => {
  const at = curves.span([35, 16000])
  assert.equal(curves.score(flat.map(() => 12), flat, at, 6).rms, 0)
  const dip = (depth) => curves.FREQS.map((f) => (f > 60 && f < 70 ? -depth : 0))
  near(curves.score(dip(30), flat, at, 6).rms, curves.score(dip(8), flat, at, 6).rms, 0.02)
})

test("the score does not depend on the level, also with a dip in it", () => {
  const at = curves.span([35, 16000])
  const c = curves.FREQS.map((f, k) => 3 * Math.sin(k / 9) - (f > 60 && f < 75 ? 25 : 0))
  const near0 = curves.score(c, flat, at, 6)
  for (const by of [-90, -58, 40]) {
    const far = curves.score(c.map((v) => v + by), flat, at, 6)
    near(far.rms, near0.rms, 0.002)
    near(far.offset + by, near0.offset, 0.02)
  }
})

test("dips deeper than the cap are listed, the deepest first", () => {
  const c = curves.FREQS.map((f) => (Math.abs(Math.log2(f / 70)) < 0.15 ? -20 : Math.abs(Math.log2(f / 300)) < 0.15 ? -11 : 0))
  const d = curves.dips(c, flat, curves.span([35, 16000]), 6, 3)
  assert.equal(d.length, 2)
  near(d[0].hz, 70, 6)
  near(d[1].hz, 300, 30)
  // The speaker's own lower end is not a dip.
  const end = curves.FREQS.map((f) => (f < 60 ? -40 * Math.log2(60 / f) : 0))
  assert.deepEqual(curves.dips(end, flat, curves.span([35, 16000]), 6, 3), [])
})

test("between swept levels the effect is interpolated, beyond them it goes on", () => {
  const p = { levels: fit.NEUTRAL, effects: { desk: [{ level: -10, db: flat.map(() => -8) }, { level: -5, db: flat.map(() => -5) }] } }
  assert.equal(fit.effect(p, "desk", -2.5)[0], -2.5)
  assert.equal(fit.effect(p, "desk", -7.5)[0], -6.5)
  assert.equal(fit.effect(p, "desk", 0), null)
  assert.equal(fit.effect(p, "bass", "extra"), undefined)
})

test("a room that one combination corrects: that combination is found", () => {
  const truth = { desk: -4, wall: -2.5, treble: 1.25, bass: "less" }
  const p = position(room())
  // A target that is exactly what this combination gives.
  const target = fit.predict(p, truth)
  const s = fit.suggest([p], options({ target: target }))
  near(s.rms, 0, 0.02)
  assert.deepEqual(s.levels, truth)
})

test("as good as trying every combination, for several rooms", () => {
  const small = { deskModeSetting: [-10, 0, 1], wallModeSetting: [-10, 0, 1], trebleAmount: [-3, 3, 0.5] }
  for (const seed of [1, 2, 3, 4]) {
    const p = position(room({ seed: seed }))
    const o = options({ target: curves.fromPoints(A.targets.harman), ranges: small })
    let best = Infinity
    const at = curves.span(o.range)
    for (const bass of ["less", "standard", "extra"]) for (let desk = -10; desk <= 0; desk += 1)
      for (let wall = -10; wall <= 0; wall += 1) for (let treble = -3; treble <= 3; treble += 1)
        best = Math.min(best, curves.score(fit.predict(p, { desk, wall, treble, bass }), o.target, at, 6).rms)
    const s = fit.suggest([p], o)
    assert.ok(s.rms <= best + 0.005, "seed " + seed + ": " + s.rms + " against " + best)
  }
})

test("a setting that brings nothing is left neutral", () => {
  const p = position(room())
  const target = curves.add(p.neutral, curves.FREQS.map((f) => (f > 3000 ? 0.05 : 0)))
  assert.deepEqual(fit.suggest([p], options({ target: target, within: 0.05 })).levels, fit.NEUTRAL)
})

test("the weights choose between the main seat and the most even result", () => {
  const a = position(room({ seed: 1 }))
  const b = position(room({ seed: 9 }))
  const rms = (p, levels) => curves.score(fit.predict(p, levels), flat, curves.span([35, 16000]), 6).rms
  const main = fit.suggest([a, b], options({ weights: [1, 0] })).levels
  const even = fit.suggest([a, b], options()).levels
  assert.deepEqual(main, fit.suggest([a], options()).levels)
  assert.ok(rms(a, main) <= rms(a, even) + 1e-9)
  assert.ok(Math.hypot(rms(a, even), rms(b, even)) <= Math.hypot(rms(a, main), rms(b, main)) + 1e-9)
})

test("levels and EQ values are the same thing; a setting the speaker lacks is not there", () => {
  const values = { deskMode: true, deskModeSetting: -3, trebleAmount: 1, bassExtension: "extra", wallMode: true }
  assert.deepEqual(fit.levelsOf(values), { desk: -3, treble: 1, bass: "extra" })
  assert.deepEqual(fit.valuesOf({ desk: 0, treble: 1 }), { deskMode: false, trebleAmount: 1 })
})

test("the plan: the user's EQ, neutral, each level, neutral again", () => {
  const mine = { deskMode: true, deskModeSetting: -3, wallMode: false, wallModeSetting: -6, trebleAmount: 0, bassExtension: "standard" }
  const s = plan.states(A.testLevels, mine, A.eqRanges, null)
  assert.deepEqual(s.map((x) => x.kind + (x.axis ? " " + x.axis + " " + x.level : "")), ["before", "neutral", "axis desk -5",
    "axis desk -10", "axis wall -5", "axis wall -10", "axis treble -3", "axis treble 3", "axis bass less", "axis bass extra", "again"])
  assert.deepEqual(plan.valuesFor(s[0], mine), mine)
  assert.deepEqual(plan.valuesFor(s[2], mine), { deskMode: true, deskModeSetting: -5, wallMode: false, trebleAmount: 0, bassExtension: "standard" })
  assert.equal(plan.states(A.testLevels, Object.assign({}, mine, { deskMode: false }), A.eqRanges, null)[0].kind, "neutral")
})

test("the plan: desk mode at 0 dB is swept switched on when asked for", () => {
  const mine = { deskMode: false, deskModeSetting: -3 }
  const zero = plan.states({ desk: [0, -5] }, mine, A.eqRanges, null)[1]
  assert.deepEqual(plan.valuesFor(zero, mine), { deskMode: true, deskModeSetting: 0 })
})

test("the next sweep level: up to the wanted distance over the background, within both limits", () => {
  assert.equal(plan.nextLevel(-40, { snrDb: 25, peakDb: -50 }, A), -25)
  assert.equal(plan.nextLevel(-40, { snrDb: 5, peakDb: -60 }, A), -12)
  // With room for both speakers together, 6 dB louder than the one heard.
  assert.equal(plan.nextLevel(-40, { snrDb: 20, peakDb: -22 }, A), -30)
  assert.equal(plan.nextLevel(-40, { snrDb: 70, peakDb: -30 }, A), -40)
  assert.equal(plan.nextLevel(-40, { snrDb: 70, peakDb: -10 }, A), -42)
  assert.equal(plan.nextLevel(-40, { error: "notHeard" }, A), -30)
  assert.equal(plan.nextLevel(-20, { error: "clipped" }, A), -30)
})

test("a correction is whole where it was swept, and nothing at neutral", () => {
  const p = Object.assign(position(room()), { correction: { db: flat.map(() => 2), levels: { desk: -4, wall: 0, treble: 0, bass: "standard" } } })
  const plain = Object.assign({}, p, { correction: null })
  const extra = (levels) => curves.subtract(fit.predict(p, levels), fit.predict(plain, levels))[50]
  near(extra({ desk: -4, wall: 0, treble: 0, bass: "standard" }), 2, 0.011)
  near(extra({ desk: -2, wall: 0, treble: 1, bass: "standard" }), 1, 0.011)
  near(extra(fit.NEUTRAL), 0, 0.011)
  // The search uses the same model as the prediction.
  const o = options({ target: curves.fromPoints(A.targets.harman) })
  const s = fit.suggest([p], o)
  near(s.rms, curves.score(fit.predict(p, s.levels), o.target, curves.span(o.range), 6).rms, 0.02)
})

test("test levels fit the speaker's range and stay spread out", () => {
  assert.deepEqual(plan.within([-5, -10], [-6, 0, 0.5]), [-3, -6])
  assert.deepEqual(plan.within([-3, 3], [-2, 2, 0.5]), [-2, 2])
  assert.deepEqual(plan.within([-5, -10], [-10, 0, 0.5]), [-5, -10])
  assert.deepEqual(plan.within(["less", "extra"], undefined), ["less", "extra"])
})

test("nothing beyond the swept levels is suggested", () => {
  const p = position(room())
  p.effects.desk = [{ level: -3, db: p.effects.desk[1].db }]
  const target = curves.add(p.neutral, p.effects.desk[0].db.map((v) => v * 3))
  assert.ok(fit.suggest([p], options({ target })).levels.desk >= -3)
})

test("a setting that was not swept counts with its typical effect, and is named", () => {
  const p = { name: "main", levels: { desk: 0, wall: 0, treble: 1, bass: "standard" }, neutral: flat, before: null, effects: {}, correction: null }
  const levels = { desk: -6, wall: 0, treble: 0, bass: "standard" }
  assert.deepEqual(fit.unswept(p, levels), ["desk", "treble"])
  const c = fit.predict(p, levels, A.typicalEffects)
  near(c[Math.round(24 * Math.log2(170 / 20))], -6, 0.1)
  near(c[Math.round(24 * Math.log2(340 / 20))], -3, 0.2)
  assert.ok(c[235] < -0.9)
  assert.equal(fit.predict(p, levels)[74], 0)
})

test("the whole response: both together in the bass, each side by power in the treble", () => {
  const at = (f) => Math.round(24 * Math.log2(f / 20))
  const c = curves.whole(flat.map(() => 6), flat, flat, 300)
  assert.deepEqual([c[at(50)], c[at(200)], c[at(450)], c[at(5000)]], [6, 6, 3.01, 3.01])
  near(c[at(300)], 4.5, 0.05)
})

test("where two speakers cancel at the mic, each alone does not, and a setting's effect is still exact", () => {
  const hear = room({ apart: 0.15 })
  const plain = { deskMode: false, wallMode: false, trebleAmount: 0, bassExtension: "standard" }
  const k = Math.round(24 * Math.log2(3333 / 20))
  // 5 cm: the first dip at 3.3 kHz is in the sweep with both, not in the response.
  const both = hear(plain, "both")
  assert.ok(both[k] < both[k - 40] - 20, both[k] + " " + both[k - 40])
  const whole = curves.whole(both, hear(plain, "left"), hear(plain, "right"), 300)
  assert.ok(Math.abs(whole[k] - whole[k - 12]) < 1)
  const louder = Object.assign({}, plain, { trebleAmount: 3 })
  const change = curves.subtract(hear(louder, "both"), both)
  const alone = curves.subtract(hear(louder, "left"), hear(plain, "left"))
  change.forEach((v, i) => near(v, alone[i], 0.03))
})
