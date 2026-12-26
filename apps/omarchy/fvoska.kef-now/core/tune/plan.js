// What a calibration sweeps, in order, and how loud.
var fit = require("./fit.js")
var controls = require("../eq/controls.js")

// How a state is swept. The response needs both speakers together (the bass)
// and each alone (the treble): core/tune/curves.js whole(). What one setting
// changes needs only one sweep with both: KEF's EQ is the same for the two, so
// where they cancel at the mic they do so in both sweeps, and the difference is
// the setting's.
var WHOLE = ["both", "left", "right"]
function channels(kind) { return kind === "axis" || kind === "again" ? ["both"] : WHOLE }

// Test levels the speaker's range [from, to, step] allows: when one is beyond
// it, all are scaled down to fit, so that they stay spread out.
function within(levels, range) {
  if (!range) return levels
  var numbers = levels.filter(function (v) { return typeof v === "number" })
  if (numbers.length === 0) return levels
  var by = numbers.reduce(function (m, v) {
    return Math.min(m, v < range[0] ? range[0] / v : v > range[1] ? range[1] / v : 1)
  }, 1)
  var out = levels.map(function (v) { return Math.round(v * by / range[2]) * range[2] })
  return out.filter(function (v, i) { return out.indexOf(v) === i })
}

// The levels of neutral: the plain speaker, the sub (if any) at subLevel.
function neutralLevels(original, subLevel) {
  var mine = fit.levelsOf(original)
  for (var axis in mine) mine[axis] = axis === "sub" ? (subLevel === undefined ? mine.sub : subLevel) : fit.NEUTRAL[axis]
  return mine
}

// original: the user's EQ values. The states to sweep:
//   before   the user's own EQ (left out when it is neutral already)
//   neutral
//   axis     one level of one setting
//   again    neutral once more, to see that nothing moved
// subFields: the EQ fields the subwoofer part chose, or null.
function states(testLevels, original, ranges, subFields) {
  var neutral = neutralLevels(original, subFields ? subFields.subwooferGain : undefined)
  var out = []
  if (subFields || !fit.sameLevels(fit.levelsOf(original), neutral)) out.push({ kind: "before", levels: fit.levelsOf(original) })
  out.push({ kind: "neutral", levels: neutral })
  ;["desk", "wall", "treble", "bass"].forEach(function (axis) {
    if (!(axis in neutral)) return
    within(testLevels[axis] || [], ranges[controls.TUNED[axis].fields.slice(-1)[0]]).forEach(function (level) {
      // Desk and wall mode at 0 dB are swept switched on, to compare with off.
      var on = level === 0 && (axis === "desk" || axis === "wall")
      if (level === fit.NEUTRAL[axis] && !on) return
      var one = {}
      one[axis] = level
      out.push({ kind: "axis", axis: axis, level: level, on: on, levels: Object.assign({}, neutral, one) })
    })
  })
  out.push({ kind: "again", levels: neutral })
  return out
}

// The EQ fields of a state, on top of the user's (which keep their amounts
// for a mode that is off).
function valuesFor(state, original, subFields) {
  if (state.kind === "before") return controls.changeable(original)
  var v = Object.assign({}, subFields, fit.valuesOf(state.levels))
  if (state.on) { v[state.axis + "Mode"] = true; v[state.axis + "ModeSetting"] = 0 }
  return v
}

// The crossovers to try: the user's own first.
function crossovers(list, original) {
  var mine = [original.highPassMode === false ? 0 : original.highPassModeFreq, original.subOutLPFreq]
  var out = mine.every(function (v) { return typeof v === "number" }) ? [mine] : []
  list.forEach(function (pair) {
    var good = Array.isArray(pair) && pair.length === 2 && pair[0] >= 0 && pair[1] > 0
    if (good && !out.some(function (x) { return x[0] === pair[0] && x[1] === pair[1] })) out.push([pair[0], pair[1]])
  })
  return out
}

// The EQ fields of a crossover (only those the speaker has).
function crossoverValues(pair, inverted, gain, original) {
  var v = { highPassMode: pair[0] > 0, subOutLPFreq: pair[1], subwooferGain: gain, subwooferPolarity: inverted ? "inverted" : "normal", subwooferPreset: "custom" }
  if (pair[0] > 0) v.highPassModeFreq = pair[0]
  for (var k in v) if (!(k in original)) delete v[k]
  return v
}

// The next sweep level after a sweep at `level`, from what the mic heard.
// a: the assumptions.
function nextLevel(level, heard, a) {
  var highest = a.sweepLevelsDb.highest
  if (heard.error === "clipped") return level - 10
  if (heard.error) return Math.min(level + 10, highest)
  var more = heard.snrDb === null ? 0 : a.sweepTargetSnrDb - heard.snrDb
  // Both speakers together are up to 6 dB louder than the one that was heard.
  return Math.round(Math.min(level + Math.max(more, 0), level + a.micPeakMaxDb - 6 - heard.peakDb, highest))
}

// The highest volume the automatic one may use.
// limitMax: the user's own highest, or -1; most: the speaker's.
function volumeCap(a, limitMax, most) { return Math.min(limitMax >= 0 ? limitMax : a.autoVolume.highest, most) }

// The volume for the next sweep, after the loudest sweep at `volume` was heard
// like this. The same: louder is not needed, or would not help.
function nextVolume(volume, heard, a, cap) {
  var v = a.autoVolume
  if (heard.ok ? heard.snrDb === null || heard.snrDb >= v.goodSnrDb : heard.error !== "notHeard") return volume
  // Nothing heard: the wrong mic or output is as likely as a low volume.
  var top = heard.ok ? cap : Math.min(cap, v.unheard)
  return Math.max(volume, Math.min(volume + v.step, top))
}

module.exports = {
  channels: channels, within: within, states: states, neutralLevels: neutralLevels, valuesFor: valuesFor,
  crossovers: crossovers, crossoverValues: crossoverValues, nextLevel: nextLevel,
  volumeCap: volumeCap, nextVolume: nextVolume
}
