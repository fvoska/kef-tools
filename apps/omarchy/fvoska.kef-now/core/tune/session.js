// What a measurement (state.tune.session) says about the EQ and a target.
var controls = require("../eq/controls.js")
var curves = require("./curves.js")
var fit = require("./fit.js")

// The target in use: { id, name (of an own file), db }.
function target(state) {
  var id = state.settings.calibration.target
  if (id === "file" && state.tune.ownTarget) return { id: id, name: state.tune.ownTarget.name, db: state.tune.ownTarget.db }
  var points = state.assumptions.values.targets[id]
  // "file" without a file is flat.
  return { id: points ? id : "flat", name: "", db: points ? curves.fromPoints(points) : curves.zeros() }
}

function range(state) { return curves.span(state.assumptions.values.fitRangeHz) }
function score(state, db, wanted) { return curves.score(db, wanted, range(state), state.assumptions.values.fitDipCapDb) }

// The EQ fields that are part of a sweep but are not a level the fit knows:
// the crossover, balance, phase … (a preset's name makes no sound).
function fixedOf(values) {
  var tuned = controls.onlyTuned(values)
  var out = {}
  for (var k in values) if (!(k in tuned) && k !== "subwooferPreset") out[k] = values[k]
  return out
}
function sameFixed(fixed, values) {
  return Object.keys(fixed).every(function (k) { return !(k in values) || values[k] === fixed[k] })
}

// The place in session.results of the newest sweep of this very EQ, or -1.
function resultFor(session, values) {
  var levels = fit.levelsOf(values)
  for (var i = session.results.length - 1; i >= 0; i--) {
    var r = session.results[i]
    if (r.kind !== "again" && fit.sameLevels(r.levels, levels) && sameFixed(r.fixed, values)) return i
  }
  return -1
}

// The result nearest the target (the first of equals), or -1.
function best(results) {
  return results.reduce(function (b, r, i) { return r.kind !== "again" && (b < 0 || r.rms < results[b].rms) ? i : b }, -1)
}

// { target, before: { db, rms }, after: { db, rms } } of a measured EQ, by the
// target in use; null when this EQ was not swept.
function measured(state, values) {
  var s = state.tune.session
  var i = s ? resultFor(s, values) : -1
  if (i < 0) return null
  var t = target(state)
  function of(db) { return { db: db, rms: score(state, db, t.db).rms } }
  return { target: { id: t.id, name: t.name }, before: of(s.results[0].db), after: of(s.results[i].db) }
}

// Can this sweep be deleted alone? Not the first, which the others are compared
// with, nor neutral, which the prediction builds on.
function deletable(session, id) {
  var r = session.results[id]
  return !!r && id > 0 && r.kind !== "neutral"
}

// The session without one sweep. That of a single setting is no longer in the
// prediction either.
function without(session, id) {
  if (!deletable(session, id)) return session
  var gone = session.results[id]
  var results = session.results.filter(function (r, i) { return i !== id })
  return Object.assign({}, session, {
    results: results,
    best: session.best === id ? best(results) : session.best > id ? session.best - 1 : session.best,
    positions: gone.kind !== "axis" ? session.positions : session.positions.map(function (p) {
      var effects = Object.assign({}, p.effects)
      effects[gone.axis] = (effects[gone.axis] || []).filter(function (e) { return e.level !== gone.level })
      if (effects[gone.axis].length === 0) delete effects[gone.axis]
      return Object.assign({}, p, { effects: effects })
    })
  })
}

module.exports = { deletable: deletable, without: without,
  target: target, range: range, score: score, fixedOf: fixedOf, sameFixed: sameFixed, resultFor: resultFor, best: best, measured: measured
}
