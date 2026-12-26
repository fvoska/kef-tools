// Responses: lists of dB at the same 240 frequencies (24 per octave from
// 20 Hz), as bin/kef-now-measure gives them.
var POINTS = 240
var PER_OCTAVE = 24
var FREQS = []
for (var i = 0; i < POINTS; i++) FREQS.push(20 * Math.pow(2, i / PER_OCTAVE))

// + 0: never -0, which a file would not keep.
function round(v) { return Math.round(v * 100) / 100 + 0 }
function isCurve(c) {
  return Array.isArray(c) && c.length === POINTS && c.every(function (v) { return typeof v === "number" && isFinite(v) })
}
function map(c, fn) { return c.map(function (v, k) { return round(fn(v, k)) }) }
function add(a, b) { return map(a, function (v, k) { return v + b[k] }) }
function subtract(a, b) { return map(a, function (v, k) { return v - b[k] }) }
function zeros() { return FREQS.map(function () { return 0 }) }

// The mean of the power, not of the dB: a deep dip in one curve must not
// pull the result down as if nothing was heard.
function average(list) {
  return FREQS.map(function (f, k) {
    var sum = 0
    list.forEach(function (c) { sum += Math.pow(10, c[k] / 10) })
    return round(10 * Math.log(sum / list.length) / Math.LN10)
  })
}

// What two speakers give for music: together in the bass, where they add up
// as waves; each alone, by power, above it. The change is spread over the
// octave around `hz`.
function whole(together, left, right, hz) {
  return FREQS.map(function (f, k) {
    var alone = 10 * Math.log(Math.pow(10, left[k] / 10) + Math.pow(10, right[k] / 10)) / Math.LN10
    var part = Math.min(Math.max(Math.log(f / hz) / Math.LN2 + 0.5, 0), 1)
    return round(together[k] * (1 - part) + alone * part)
  })
}

// Smoothed for the eye, over 1/perOctave octave. Never used for the fit.
function smooth(c, perOctave) {
  var half = Math.max(0, Math.round(PER_OCTAVE / perOctave / 2))
  return c.map(function (v, k) {
    var sum = 0
    var from = Math.max(0, k - half)
    var to = Math.min(POINTS - 1, k + half)
    for (var j = from; j <= to; j++) sum += Math.pow(10, c[j] / 10)
    return round(10 * Math.log(sum / (to - from + 1)) / Math.LN10)
  })
}

// [[Hz, dB], …] at our frequencies, read on a logarithmic axis; flat beyond the ends.
function fromPoints(points) {
  var p = points.filter(function (x) { return Array.isArray(x) && x[0] > 0 && isFinite(x[1]) })
    .sort(function (a, b) { return a[0] - b[0] })
  if (p.length === 0) return zeros()
  return FREQS.map(function (f) {
    if (f <= p[0][0]) return p[0][1]
    for (var j = 1; j < p.length; j++) {
      if (f > p[j][0]) continue
      return round(p[j - 1][1] + (p[j][1] - p[j - 1][1]) * Math.log(f / p[j - 1][0]) / Math.log(p[j][0] / p[j - 1][0]))
    }
    return p[p.length - 1][1]
  })
}

// The first and the last index within a range in Hz.
function span(range) {
  var from = 0
  var to = POINTS - 1
  while (from < to && FREQS[from] < range[0]) from++
  while (to > from && FREQS[to] > range[1]) to--
  return { from: from, to: to }
}

// How far `c` is from `target` in `at` (a span): { rms, offset }. The level
// is free: offset is what to add to `c` to match best. What lies under the
// target by more than cap counts as cap.
function score(c, target, at, cap) {
  var n = at.to - at.from + 1
  var sum = 0
  var k
  // The plain mean first: a recording lies tens of dB below the target, and
  // with the cap each pass moves by no more than that.
  for (k = at.from; k <= at.to; k++) sum += c[k] - target[k]
  var offset = -sum / n
  for (var pass = 0; pass < 50; pass++) {
    sum = 0
    for (k = at.from; k <= at.to; k++) sum += Math.max(c[k] + offset - target[k], -cap)
    offset -= sum / n
    if (Math.abs(sum / n) < 0.002) break
  }
  sum = 0
  for (k = at.from; k <= at.to; k++) {
    var e = Math.max(c[k] + offset - target[k], -cap)
    sum += e * e
  }
  return { rms: Math.sqrt(sum / n), offset: offset }
}

// The RMS difference of two curves, level aside.
function distance(a, b, at) { return score(a, b, at, 1e9).rms }

// The dips KEF's EQ cannot fill: [{ hz, db }], the deepest first. What is
// still down at an end of the span is where the speaker stops, not a dip.
function dips(c, target, at, cap, most) {
  var s = smooth(c, 6)
  var offset = score(s, target, at, cap).offset
  var out = []
  var worst = null
  var inside = false
  for (var k = at.from; k <= at.to; k++) {
    var under = target[k] - s[k] - offset
    if (under <= cap) {
      if (worst) out.push(worst)
      worst = null
      inside = true
    } else if (inside && (!worst || under > worst.db)) worst = { hz: Math.round(FREQS[k]), db: Math.round(under) }
  }
  return out.sort(function (a, b) { return b.db - a.db }).slice(0, most)
}

module.exports = {
  FREQS: FREQS, POINTS: POINTS, isCurve: isCurve, add: add, subtract: subtract, zeros: zeros, average: average, whole: whole,
  smooth: smooth, fromPoints: fromPoints, span: span, score: score, distance: distance, dips: dips
}
