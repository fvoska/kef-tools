// What KEF's settings do in this room, and the combination nearest a target.
//
// A position is one place of the mic:
//   { name, neutral, before, effects: { desk: [{ level, db }], … }, correction }
// neutral: the response with the settings neutral; effects: what each swept
// level adds to it; correction: { db, levels }, what a sweep at those levels
// showed the prediction to miss (null until then).
//
// `levels` is where each setting is: { desk: -5, wall: 0, treble: 1.5, bass:
// "standard" }. Desk and wall mode at 0 are off.
//
// The fit takes a list of positions with weights: one for now. For several
// places, all the weight on the main seat gives the best result there, equal
// weights the most even one.
var curves = require("./curves.js")
var controls = require("../eq/controls.js")

var NEUTRAL = { desk: 0, wall: 0, treble: 0, bass: "standard" }

// What `level` of a setting adds, or null when it is not known.
function effect(position, axis, level) {
  if (level === NEUTRAL[axis]) return null
  var known = position.effects[axis] || []
  if (typeof level !== "number") {
    var hit = known.filter(function (e) { return e.level === level })[0]
    return hit ? hit.db : null
  }
  // Neutral is level 0 with no effect, unless level 0 was swept: a mode that
  // is on at 0 dB may differ from off. Beyond the ends the last two go on.
  var list = known.slice()
  if (!list.some(function (e) { return e.level === 0 })) list.push({ level: 0, db: curves.zeros() })
  if (list.length < 2) return null
  list.sort(function (a, b) { return a.level - b.level })
  var i = 1
  while (i < list.length - 1 && list[i].level < level) i++
  var a = list[i - 1]
  var b = list[i]
  var part = (level - a.level) / (b.level - a.level)
  return a.db.map(function (v, k) { return v + (b.db[k] - v) * part })
}

// How much of the correction counts when `axis` is at `level`: all at the level
// it was swept at, none at neutral (which was measured), at most double. In
// simulated rooms this beat a correction that is the same everywhere.
function share(correction, axis, level) {
  var swept = correction.levels[axis]
  if (typeof swept !== "number" || swept === NEUTRAL[axis]) return 1
  return Math.max(0, Math.min(2, level / swept))
}

function predict(position, levels) {
  var out = position.neutral
  for (var axis in NEUTRAL) {
    var e = axis in levels ? effect(position, axis, levels[axis]) : null
    if (e) out = curves.add(out, e)
  }
  if (!position.correction) return out
  var part = 1
  for (axis in levels) part *= share(position.correction, axis, levels[axis])
  return curves.add(out, position.correction.db.map(function (v) { return v * part }))
}

// The settings the measurement knows, and the levels to choose from.
function grids(positions, ranges) {
  var out = {}
  for (var axis in NEUTRAL) {
    var known = positions[0].effects[axis]
    if (!known || known.length === 0) continue
    if (axis === "bass") {
      out.bass = ["standard"].concat(known.map(function (e) { return e.level }))
      continue
    }
    var r = ranges[controls.TUNED[axis].fields.slice(-1)[0]]
    var list = []
    for (var v = r[0]; v <= r[1] + 1e-9; v += r[2]) list.push(Math.round(v * 1000) / 1000)
    if (list.indexOf(0) < 0) list.push(0)
    out[axis] = list.sort(function (a, b) { return a - b })
  }
  return out
}

// options: { target, range, cap, within, ranges, weights }
// → { levels, rms } (rms over the positions).
function suggest(positions, options) {
  var at = curves.span(options.range)
  var weights = options.weights || positions.map(function () { return 1 })
  var total = weights.reduce(function (a, b) { return a + b }, 0)
  var grid = grids(positions, options.ranges)
  var axes = Object.keys(grid)

  // Only the fit's own frequencies, and each level's effect once.
  function cut(c) { return c.slice(at.from, at.to + 1) }
  var n = { from: 0, to: at.to - at.from }
  var target = cut(options.target)
  var data = positions.map(function (p) {
    var fx = {}
    var shares = {}
    axes.forEach(function (axis) {
      fx[axis] = grid[axis].map(function (l) { var e = effect(p, axis, l); return e ? cut(e) : null })
      shares[axis] = grid[axis].map(function (l) { return p.correction ? share(p.correction, axis, l) : 0 })
    })
    return { base: cut(p.neutral), fx: fx, miss: p.correction ? cut(p.correction.db) : null, shares: shares }
  })

  var seen = {}
  // index: the position in its grid, per axis.
  function cost(index) {
    var key = index.join(",")
    if (key in seen) return seen[key]
    var sum = 0
    for (var p = 0; p < data.length; p++) {
      if (weights[p] <= 0) continue
      var c = data[p].base.slice()
      var k
      var part = 1
      for (var a = 0; a < axes.length; a++) {
        var e = data[p].fx[axes[a]][index[a]]
        if (e) for (k = 0; k < c.length; k++) c[k] += e[k]
        part *= data[p].shares[axes[a]][index[a]]
      }
      if (data[p].miss) for (k = 0; k < c.length; k++) c[k] += data[p].miss[k] * part
      var rms = curves.score(c, target, n, options.cap).rms
      sum += weights[p] * rms * rms
    }
    seen[key] = Math.sqrt(sum / total)
    return seen[key]
  }

  // Coarse: about six levels of each setting, in every combination.
  var starts = axes.reduce(function (list, axis) {
    var size = grid[axis].length
    var step = axis === "bass" ? 1 : Math.max(1, Math.round(size / 6))
    var out = []
    list.forEach(function (index) {
      for (var i = 0; i < size; i += step) out.push(index.concat(i))
    })
    return out
  }, [[]])
  starts.push(axes.map(function (axis) { return grid[axis].indexOf(NEUTRAL[axis]) }))
  starts.sort(function (a, b) { return cost(a) - cost(b) })

  // Fine: from the best few, move one or two settings while it helps.
  function moved(index, a, by) {
    var next = index[a] + by
    if (next < 0 || next >= grid[axes[a]].length) return null
    var out = index.slice()
    out[a] = next
    return out
  }
  function descend(index) {
    for (var better = true; better;) {
      better = false
      for (var a = 0; a < axes.length; a++) {
        for (var i = -2; i <= 2; i++) {
          for (var b = a; b < axes.length; b++) {
            for (var j = -2; j <= 2; j++) {
              var one = moved(index, a, i)
              var two = one && b !== a ? moved(one, b, j) : one
              if (two && cost(two) < cost(index) - 1e-9) { index = two; better = true }
            }
          }
        }
      }
    }
    return index
  }
  var best = starts.slice(0, 6).map(descend).sort(function (a, b) { return cost(a) - cost(b) })[0]

  // Simpler: leave out what brings (nearly) nothing, the least useful first.
  var limit = cost(best) + options.within
  for (;;) {
    var simpler = null
    axes.forEach(function (axis, a) {
      var zero = grid[axis].indexOf(NEUTRAL[axis])
      if (best[a] === zero) return
      var out = best.slice()
      out[a] = zero
      if (cost(out) <= limit && (!simpler || cost(out) < cost(simpler))) simpler = out
    })
    if (!simpler) break
    best = simpler
  }

  var levels = {}
  axes.forEach(function (axis, a) { levels[axis] = grid[axis][best[a]] })
  return { levels: levels, rms: cost(best) }
}

// The levels in EQ values, for the settings `known` has.
function levelsOf(values) {
  var out = {}
  for (var axis in NEUTRAL) {
    var fields = controls.TUNED[axis].fields
    if (fields.every(function (f) { return f in values })) out[axis] = controls.axisLevel(axis, values)
  }
  return out
}
function valuesOf(levels) {
  var out = {}
  for (var axis in levels) Object.assign(out, controls.axisValues(axis, levels[axis]))
  return out
}
function sameLevels(a, b) {
  return Object.keys(NEUTRAL).every(function (axis) { return !(axis in a) || !(axis in b) || a[axis] === b[axis] })
}

module.exports = {
  NEUTRAL: NEUTRAL, effect: effect, predict: predict, suggest: suggest,
  levelsOf: levelsOf, valuesOf: valuesOf, sameLevels: sameLevels
}
