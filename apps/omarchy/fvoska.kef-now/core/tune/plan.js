// What a calibration sweeps, in order, and how loud.
var fit = require("./fit.js")

var CHANNELS = ["left", "right"]

// original: the user's EQ values. Each state is swept on both channels:
//   before   the user's own EQ (left out when it is neutral already)
//   neutral
//   axis     one level of one setting
//   again    neutral once more, to see that nothing moved
function states(testLevels, original) {
  var mine = fit.levelsOf(original)
  var neutral = {}
  for (var axis in mine) neutral[axis] = fit.NEUTRAL[axis]
  var out = []
  if (!fit.sameLevels(mine, neutral)) out.push({ kind: "before", levels: mine })
  out.push({ kind: "neutral", levels: neutral })
  for (axis in mine) {
    (testLevels[axis] || []).forEach(function (level) {
      // Desk and wall mode at 0 dB are swept switched on, to compare with off.
      var on = level === 0 && (axis === "desk" || axis === "wall")
      if (level === fit.NEUTRAL[axis] && !on) return
      var one = {}
      one[axis] = level
      out.push({ kind: "axis", axis: axis, level: level, on: on, levels: Object.assign({}, neutral, one) })
    })
  }
  out.push({ kind: "again", levels: neutral })
  return out
}

// The EQ fields of a state, on top of the user's (which keep their amounts
// for a mode that is off).
function valuesFor(state, original) {
  if (state.kind === "before") return original
  var v = fit.valuesOf(state.levels)
  if (state.on) { v[state.axis + "Mode"] = true; v[state.axis + "ModeSetting"] = 0 }
  return v
}

// The next sweep level after a sweep at `level`, from what the mic heard.
// a: the assumptions.
function nextLevel(level, heard, a) {
  var highest = a.sweepLevelsDb.highest
  if (heard.error === "clipped") return level - 10
  if (heard.error) return Math.min(level + 10, highest)
  var more = heard.snrDb === null ? 0 : a.sweepTargetSnrDb - heard.snrDb
  return Math.round(Math.min(level + Math.max(more, 0), level + a.micPeakMaxDb - heard.peakDb, highest))
}

module.exports = { CHANNELS: CHANNELS, states: states, valuesFor: valuesFor, nextLevel: nextLevel }
