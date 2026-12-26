// A listening room for tests: what the mic hears for an EQ setting. The
// speaker's settings are shelves and bells of plausible size, not KEF's.
const curves = require("../../core/tune/curves.js")

// A real recording is far below full scale.
const LEVEL = -58

const octaves = (f, c) => Math.log2(f / c)
const bell = (f, c, width, db) => db * Math.exp(-Math.pow(octaves(f, c) / width, 2))
const above = (f, c) => 1 / (1 + Math.pow(c / f, 2))
const below = (f, c) => 1 - above(f, c)

// options: seed (another room), interact (dB by which desk and wall mode
// together do more than each alone), uneven (desk and wall mode do more, or
// less, between the swept levels than a straight line says); channel
// differences are small and fixed.
function room(options) {
  const o = Object.assign({ seed: 1, interact: 0, uneven: 0 }, options)
  let x = o.seed * 7919
  const random = () => { x = (x * 48271) % 2147483647; return x / 2147483647 }
  const modes = [0, 1, 2, 3, 4].map(() => ({ hz: 40 * Math.pow(2, random() * 3), db: random() * 14 - 6, width: 0.1 + random() * 0.2 }))
  const boundary = { low: 3 + random() * 4, desk: 2 + random() * 4, top: random() * 4 - 3 }
  const plain = (f, channel) => modes.reduce((s, m) => s + bell(f, m.hz * (channel === "right" ? 1.03 : 1), m.width, m.db), 0)
    + boundary.low * below(f, 200) + bell(f, 170, 0.8, boundary.desk) + boundary.top * above(f, 5000) - 24 * below(f, 30) + LEVEL
  const real = (level) => level * (1 + o.uneven * Math.sin(Math.PI * level / -5))
  // The response in dB for EQ values as the speaker has them.
  return (eq, channel) => curves.FREQS.map((f) => {
    const desk = eq.deskMode ? real(eq.deskModeSetting) : 0
    const wall = eq.wallMode ? real(eq.wallModeSetting) : 0
    let db = plain(f, channel) + bell(f, 170, 0.7, desk) + wall * below(f, 250) + eq.trebleAmount * above(f, 4000)
    if (eq.bassExtension === "less") db -= 5 * below(f, 60)
    if (eq.bassExtension === "extra") db += 4 * below(f, 55)
    return db + o.interact * (desk / 10) * (wall / 10) * bell(f, 120, 1, 1)
  })
}

// The room as calibration knows it after its sweeps.
function position(hear) {
  const eq = (v) => curves.average(["left", "right"].map((c) => hear(Object.assign(
    { deskMode: false, wallMode: false, trebleAmount: 0, bassExtension: "standard" }, v), c)))
  const neutral = eq({})
  const effect = (level, v) => ({ level: level, db: curves.subtract(eq(v), neutral) })
  return {
    name: "main", levels: { desk: 0, wall: 0, treble: 0, bass: "standard" }, neutral: neutral, before: null, correction: null, effects: {
      desk: [-5, -10].map((l) => effect(l, { deskMode: true, deskModeSetting: l })),
      wall: [-5, -10].map((l) => effect(l, { wallMode: true, wallModeSetting: l })),
      treble: [-3, 3].map((l) => effect(l, { trebleAmount: l })),
      bass: ["less", "extra"].map((l) => effect(l, { bassExtension: l }))
    }
  }
}

module.exports = { room, position }
