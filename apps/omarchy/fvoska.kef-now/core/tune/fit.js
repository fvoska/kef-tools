// What KEF's settings do in this room, and the combination nearest a target.
//
// A position is one place of the mic:
//   { name, levels, neutral, before, effects: { desk: [{ level, db }], … }, correction }
// neutral: the response with the settings at `levels`; effects: what each swept
// level adds to it; correction: { db, levels }, what a sweep at those levels
// showed the prediction to miss (null until then).
//
// `levels` says where each setting is: { desk: -5, wall: 0, treble: 1.5, bass:
// "standard", sub: 2 }. Desk and wall mode at 0 are off; sub is the
// subwoofer's level, there only with a sub.
//
// The fit takes a list of positions with weights: one for now. For several
// places, all the weight on the main seat gives the best result there, equal
// weights the most even one.
var curves = require("./curves.js")
var controls = require("../eq/controls.js")
var typical = require("./typical.js").typical

var NEUTRAL = { desk: 0, wall: 0, treble: 0, bass: "standard" }
var AXES = ["desk", "wall", "treble", "bass", "sub"]

function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) }

// What `level` of a setting adds to position.neutral, from sweeps: null for
// nothing, undefined when the setting was not swept.
function effect(position, axis, level) {
  var base = position.levels[axis]
  if (level === base) return null
  var known = position.effects[axis] || []
  if (known.length === 0) return undefined
  if (typeof level !== "number") {
    var hit = known.filter(function (e) { return e.level === level })[0]
    return hit ? hit.db : undefined
  }
  // The level neutral was swept at adds nothing, unless it is in the list: a
  // mode that is on at 0 dB may differ from off. Beyond the ends the last two
  // go on.
  var list = known.slice()
  if (!list.some(function (e) { return e.level === base })) list.push({ level: base, db: curves.zeros() })
  if (list.length < 2) return undefined
  list.sort(function (a, b) { return a.level - b.level })
  var i = 1
  while (i < list.length - 1 && list[i].level < level) i++
  var a = list[i - 1]
  var b = list[i]
  var part = (level - a.level) / (b.level - a.level)
  return a.db.map(function (v, k) { return v + (b.db[k] - v) * part })
}

// The settings in `levels` that differ from the sweep and were never swept.
function unswept(position, levels) {
  return AXES.filter(function (axis) {
    return has(levels, axis) && has(position.levels, axis) && effect(position, axis, levels[axis]) === undefined
  })
}

// How much of the correction counts when `axis` is at `level`: all at the level
// it was swept at, none at neutral (which was measured), at most double. In
// simulated rooms this beat a correction that is the same everywhere.
function share(position, axis, level) {
  var base = position.levels[axis]
  var swept = position.correction.levels[axis]
  if (typeof swept !== "number" || typeof base !== "number" || swept === base) return 1
  return Math.max(0, Math.min(2, (level - base) / (swept - base)))
}

// numbers (assumptions typicalEffects): a setting that was not swept counts
// with its typical effect; without them it counts for nothing.
function predict(position, levels, numbers) {
  var out = position.neutral
  AXES.forEach(function (axis) {
    if (!has(levels, axis) || !has(position.levels, axis)) return
    var e = effect(position, axis, levels[axis])
    if (e === undefined && numbers) e = curves.subtract(typical(axis, levels[axis], numbers), typical(axis, position.levels[axis], numbers))
    if (e) out = curves.add(out, e)
  })
  if (!position.correction) return out
  var part = 1
  for (var axis in levels) if (has(position.levels, axis)) part *= share(position, axis, levels[axis])
  return curves.add(out, position.correction.db.map(function (v) { return v * part }))
}

// The settings that were swept, and the levels to choose from: never beyond
// the swept ones.
function grids(position, ranges) {
  var out = {}
  AXES.forEach(function (axis) {
    var known = position.effects[axis]
    if (!known || known.length === 0) return
    var base = position.levels[axis]
    var levels = [base].concat(known.map(function (e) { return e.level }))
    if (typeof base !== "number") { out[axis] = levels; return }
    var step = (ranges[controls.TUNED[axis].fields.slice(-1)[0]] || [0, 0, 0.5])[2]
    var low = Math.min.apply(null, levels)
    var high = Math.max.apply(null, levels)
    var list = []
    for (var v = low; v <= high + 1e-9; v += step) list.push(Math.round(v * 1000) / 1000)
    if (list.indexOf(base) < 0) list.push(base)
    out[axis] = list.sort(function (a, b) { return a - b })
  })
  return out
}

// options: { target, range, cap, within, ranges, weights }
// → { levels, rms } (rms over the positions).
function suggest(positions, options) {
  var at = curves.span(options.range)
  var weights = options.weights || positions.map(function () { return 1 })
  var total = weights.reduce(function (a, b) { return a + b }, 0)
  var grid = grids(positions[0], options.ranges)
  var axes = Object.keys(grid)
  var base = axes.map(function (axis) { return grid[axis].indexOf(positions[0].levels[axis]) })

  // Only the fit's own frequencies, every `thin`th of them, and each level's
  // effect once. → a function from an index (the place in its grid, per axis)
  // to the error.
  function errors(thin) {
    function cut(c) { return c.filter(function (v, k) { return k >= at.from && k <= at.to && (k - at.from) % thin === 0 }) }
    var target = cut(options.target)
    var n = { from: 0, to: target.length - 1 }
    var data = positions.map(function (p) {
      var fx = {}
      var shares = {}
      axes.forEach(function (axis) {
        fx[axis] = grid[axis].map(function (l) { var e = effect(p, axis, l); return e ? cut(e) : null })
        shares[axis] = grid[axis].map(function (l) { return p.correction ? share(p, axis, l) : 0 })
      })
      return { base: cut(p.neutral), fx: fx, miss: p.correction ? cut(p.correction.db) : null, shares: shares }
    })
    var seen = {}
    return function (index) {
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
  }

  // Coarse: about five levels of each setting in every combination, on every
  // fourth frequency (it runs in the shell's own engine: no long stalls).
  var rough = errors(4)
  var starts = axes.reduce(function (list, axis) {
    var size = grid[axis].length
    var step = typeof grid[axis][0] === "number" ? Math.max(1, Math.round(size / 5)) : 1
    var out = []
    list.forEach(function (index) {
      for (var i = 0; i < size; i += step) out.push(index.concat(i))
    })
    return out
  }, [[]])
  starts.push(base)
  starts.sort(function (a, b) { return rough(a) - rough(b) })

  // Fine: from the best few, move one or two settings while it helps.
  function moved(index, a, by) {
    var next = index[a] + by
    if (next < 0 || next >= grid[axes[a]].length) return null
    var out = index.slice()
    out[a] = next
    return out
  }
  function descend(cost, index) {
    for (var better = true; better;) {
      better = false
      for (var a = 0; a < axes.length; a++) {
        for (var i = -2; i <= 2; i++) {
          var one = moved(index, a, i)
          if (!one) continue
          if (cost(one) < cost(index) - 1e-9) { index = one; better = true }
          for (var b = a + 1; b < axes.length; b++) {
            for (var j = -2; j <= 2; j++) {
              var two = i !== 0 && j !== 0 ? moved(one, b, j) : null
              if (two && cost(two) < cost(index) - 1e-9) { index = two; better = true }
            }
          }
        }
      }
    }
    return index
  }
  var cost = errors(1)
  var best = starts.slice(0, 5).map(function (s) { return descend(rough, s) }).concat([base])
    .sort(function (a, b) { return cost(a) - cost(b) }).slice(0, 2)
    .map(function (s) { return descend(cost, s) }).sort(function (a, b) { return cost(a) - cost(b) })[0]

  // Simpler: leave out what brings (nearly) nothing, the least useful first.
  var limit = cost(best) + options.within
  for (;;) {
    var simpler = null
    axes.forEach(function (axis, a) {
      if (best[a] === base[a]) return
      var out = best.slice()
      out[a] = base[a]
      if (cost(out) <= limit && (!simpler || cost(out) < cost(simpler))) simpler = out
    })
    if (!simpler) break
    best = simpler
  }

  var levels = Object.assign({}, positions[0].levels)
  axes.forEach(function (axis, a) { levels[axis] = grid[axis][best[a]] })
  return { levels: levels, rms: cost(best) }
}

// The levels in EQ values, for the settings the speaker has.
function levelsOf(values) {
  var out = {}
  AXES.forEach(function (axis) {
    if (axis === "sub" && !controls.subOn(values)) return
    if (controls.TUNED[axis].fields.every(function (f) { return f in values })) out[axis] = controls.axisLevel(axis, values)
  })
  return out
}
function valuesOf(levels) {
  var out = {}
  for (var axis in levels) Object.assign(out, controls.axisValues(axis, levels[axis]))
  return out
}
function sameLevels(a, b) {
  return AXES.every(function (axis) { return !has(a, axis) || !has(b, axis) || a[axis] === b[axis] })
}

module.exports = {
  NEUTRAL: NEUTRAL, AXES: AXES, effect: effect, unswept: unswept, predict: predict, suggest: suggest,
  levelsOf: levelsOf, valuesOf: valuesOf, sameLevels: sameLevels
}
