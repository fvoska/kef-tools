// The subwoofer. The speakers (M) and the sub (S) meet in the air as waves, so
// what they add up to depends on their phase, and changes in dB do not add up.
// But three sweeps at one crossover give it all, at every frequency:
//   normal    |M + S|²    = |M|² + |S|² + X
//   inverted  |M - S|²    = |M|² + |S|² - X
//   louder    |M + g·S|²  = |M|² + g²|S|² + g·X
// From those three: |M|², |S|² and X, and with them the sum for every sub level
// and both polarities. Only loudness is needed, not when the sound arrived.
var curves = require("./curves.js")

function power(db) { return Math.pow(10, db / 10) }

// normal, inverted, louder: dB curves; boost: how much louder, in dB.
function split(normal, inverted, louder, boost) {
  var g = Math.pow(10, boost / 20)
  var out = { m: [], s: [], x: [] }
  curves.FREQS.forEach(function (f, k) {
    var a = power(normal[k])
    var b = power(inverted[k])
    var both = (a + b) / 2
    var x = (a - b) / 2
    var s = Math.min(Math.max((power(louder[k]) - both - g * x) / (g * g - 1), 0), both)
    var m = both - s
    // Noise can ask for more than two waves of this size can do.
    var most = 2 * Math.sqrt(m * s)
    out.m.push(m)
    out.s.push(s)
    out.x.push(Math.min(Math.max(x, -most), most))
  })
  return out
}

// The response with the sub at `gain` dB from where it was swept.
function join(parts, gain, inverted) {
  var g = Math.pow(10, gain / 20)
  return curves.FREQS.map(function (f, k) {
    var p = parts.m[k] + g * g * parts.s[k] + (inverted ? -1 : 1) * g * parts.x[k]
    // A perfect hole is noise: 40 dB under the louder of the two is deep enough.
    return 10 * Math.log(Math.max(p, 1e-4 * Math.max(parts.m[k], g * g * parts.s[k]), 1e-20)) / Math.LN10
  })
}

// The bass against the target, at the level the speakers set above it.
// at: { bass, anchor } as spans.
function score(db, target, at, cap) {
  var offset = 0
  var k
  for (k = at.anchor.from; k <= at.anchor.to; k++) offset += (target[k] - db[k]) / (at.anchor.to - at.anchor.from + 1)
  var sum = 0
  for (k = at.bass.from; k <= at.bass.to; k++) {
    var e = Math.max(db[k] + offset - target[k], -cap)
    sum += e * e
  }
  return Math.sqrt(sum / (at.bass.to - at.bass.from + 1))
}

// sets: [{ high, low, parts }] (one per crossover, swept at sub level `base`);
// gains: the levels to choose from. → { index, inverted, gain, rms }
function best(sets, target, options) {
  var out = null
  sets.forEach(function (set, index) {
    [false, true].forEach(function (inverted) {
      options.gains.forEach(function (gain) {
        var rms = score(join(set.parts, gain - options.base, inverted), target, options.at, options.cap)
        if (!out || rms < out.rms - 1e-9) out = { index: index, inverted: inverted, gain: gain, rms: rms }
      })
    })
  })
  return out
}

// How far the sub alone lies under the speakers alone, in dB, each where it
// plays: a big number is a sub that is off.
function under(parts, at) {
  function mean(list, span) {
    var sum = 0
    for (var k = span.from; k <= span.to; k++) sum += list[k]
    return sum / (span.to - span.from + 1)
  }
  return 10 * Math.log(mean(parts.m, at.anchor) / Math.max(mean(parts.s, at.bass), 1e-30)) / Math.LN10
}

module.exports = { split: split, join: join, score: score, best: best, under: under }
