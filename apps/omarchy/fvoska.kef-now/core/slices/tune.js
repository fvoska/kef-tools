// The tune slice: what calibration needs (mics, outputs, the mic's file, an
// own target), the run while one is on, and the last measurement (session).
//
// run: null, or { kind: "calibrate" | "measure", phase, step, total, what,
//   channel, left, retry, round }
//   phase: ready | level | countdown | sweep | verify | restore
// session: {
//   at, name, input, volume, level (of the sweeps), cal, target: { id, name },
//   original: the user's EQ values before it, fixed: the EQ fields calibration
//   leaves alone, positions: [core/tune/fit.js], moved (dB between the first and
//   last neutral sweep), results: [{ levels, db, rms, predicted, round }], best:
//   an index of results }
// restore: while test settings are on the speaker, { values, tests }: the
//   user's EQ and the settings that are tested. It is saved, so a shell that
//   dies during a run puts the EQ back at the next start (effects/tune.js).
var E = require("../events.js").E
var curves = require("../tune/curves.js")

var MAX_POSITIONS = 20
var MAX_RESULTS = 30

function initial() {
  return {
    loaded: false,
    devices: { status: "idle", sources: [], sinks: [], numpy: true, error: null },   // status: idle | looking | ok | failed
    cal: { status: "none", info: null, error: null },                                // status: none | reading | ok | failed
    ownTarget: null,                                                                 // { name, db }
    targetError: null,
    run: null, failure: null, session: null, restore: null
  }
}

function set(slice, patch) { return Object.assign({}, slice, patch) }
function isObject(v) { return !!v && typeof v === "object" && !Array.isArray(v) }
function objects(list, most) { return Array.isArray(list) ? list.filter(isObject).slice(0, most) : [] }

function problem(answer) {
  return Object.assign({}, answer, { error: String(answer.error || "failed"), text: String(answer.text || "").slice(0, 400) })
}

// A saved session with everything the views and the fit rely on, or null.
function validSession(s) {
  if (!isObject(s) || !isObject(s.original) || !isObject(s.fixed) || !isObject(s.target)) return null
  var positions = objects(s.positions, MAX_POSITIONS)
  var good = positions.length > 0 && positions.every(function (p) {
    return curves.isCurve(p.neutral) && (p.before === null || curves.isCurve(p.before))
      && (p.correction === null || (isObject(p.correction) && isObject(p.correction.levels) && curves.isCurve(p.correction.db))) && isObject(p.effects)
      && Object.keys(p.effects).every(function (axis) {
        return Array.isArray(p.effects[axis]) && p.effects[axis].every(function (e) { return isObject(e) && curves.isCurve(e.db) })
      })
  })
  if (!good) return null
  var results = objects(s.results, MAX_RESULTS)
  if (!results.every(function (r) { return isObject(r.levels) && curves.isCurve(r.db) && typeof r.rms === "number" })) return null
  return Object.assign({}, s, { positions: positions, results: results, best: results[s.best] ? s.best : -1 })
}

function load(slice, text) {
  var f = null
  try { f = JSON.parse(text || "{}") } catch (e) { f = null }
  if (!isObject(f)) f = {}
  var own = isObject(f.ownTarget) && curves.isCurve(f.ownTarget.db)
    ? { name: String(f.ownTarget.name || "").slice(0, 60), db: f.ownTarget.db } : null
  var r = f.restore
  return set(slice, {
    loaded: true, ownTarget: own, session: validSession(f.session),
    restore: isObject(r) && isObject(r.values) && Array.isArray(r.tests) ? { values: r.values, tests: r.tests.filter(isObject) } : null
  })
}

function toFileText(slice) {
  return JSON.stringify({ version: 1, restore: slice.restore, ownTarget: slice.ownTarget, session: slice.session }) + "\n"
}

function reduce(slice, event) {
  var a = event.answer
  switch (event.type) {
  case E.TUNE_LOADED:
    return slice.loaded ? slice : load(slice, event.text)
  case E.UI_TUNE_DEVICES:
    return set(slice, { devices: set(slice.devices, { status: "looking" }) })
  case E.TUNE_DEVICES:
    return set(slice, { devices: a.ok
      ? { status: "ok", sources: objects(a.sources, 50), sinks: objects(a.sinks, 50), numpy: a.numpy !== false, error: null }
      : { status: "failed", sources: [], sinks: [], numpy: true, error: problem(a) } })
  case E.UI_TUNE_CAL_FILE:
    return set(slice, { cal: event.path === "" ? { status: "none", info: null, error: null } : set(slice.cal, { status: "reading", error: null }) })
  case E.TUNE_CAL_FILE:
    // A file that can't be read leaves the one in use.
    return set(slice, { cal: a.ok ? { status: "ok", info: a, error: null }
      : { status: slice.cal.info ? "ok" : "failed", info: slice.cal.info, error: problem(a) } })
  case E.TUNE_TARGET_FILE:
    return a.ok && curves.isCurve(a.db)
      ? set(slice, { ownTarget: { name: String(a.name || "").slice(0, 60), db: a.db }, targetError: null })
      : set(slice, { targetError: problem(a.ok ? { error: "file" } : a) })
  case E.TUNE_STARTED:
    return set(slice, {
      run: { kind: event.kind, phase: "ready", step: 0, total: 0, what: null, channel: "", left: 0, retry: 0, round: 0 },
      failure: null
    })
  case E.TUNE_RESTORE:
    return set(slice, { restore: event.restore })
  case E.TUNE_PROGRESS:
    return slice.run ? set(slice, { run: set(slice.run, event.run) }) : slice
  case E.TUNE_SESSION:
    return set(slice, { session: event.session })
  case E.TUNE_ENDED:
    return set(slice, { run: null, failure: event.failure ? problem(event.failure) : null, restore: event.restored ? null : slice.restore })
  }
  return slice
}

module.exports = { key: "tune", initial: initial, reduce: reduce, toFileText: toFileText }
