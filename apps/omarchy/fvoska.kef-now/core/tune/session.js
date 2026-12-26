// What a measurement (state.tune.session) says about the EQ and a target.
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

// The response before calibration: with the user's own EQ.
function beforeOf(session) { return session.positions[0].before || session.positions[0].neutral }

function sameFixed(session, values) {
  return Object.keys(session.fixed).every(function (k) { return !(k in values) || values[k] === session.fixed[k] })
}

// The newest sweep of this very EQ, or null.
function resultFor(session, values) {
  if (!sameFixed(session, values)) return null
  var levels = fit.levelsOf(values)
  for (var i = session.results.length - 1; i >= 0; i--) if (fit.sameLevels(session.results[i].levels, levels)) return session.results[i]
  return null
}

// { target, before: { db, rms }, after: { db, rms } } of a measured EQ, by the
// target in use; null when this EQ was not swept.
function measured(state, values) {
  var s = state.tune.session
  var r = s ? resultFor(s, values) : null
  if (!r) return null
  var t = target(state)
  function of(db) { return { db: db, rms: score(state, db, t.db).rms } }
  return { target: { id: t.id, name: t.name }, before: of(beforeOf(s)), after: of(r.db) }
}

module.exports = {
  target: target, range: range, score: score, beforeOf: beforeOf, sameFixed: sameFixed, resultFor: resultFor, measured: measured
}
