// The tune slice: what calibration needs (mics, outputs, the mic's file, an
// own target), the run while one is on, and the last measurement (session).
//
// run: null, or {
//   kind: "calibrate" | "measure", phase: ready | level | countdown | sweep |
//   verify | restore, step, total (sweeps), channel, left, retry,
//   parts: [{ what, rms, done }], part (the one that is on, or -1),
//   volume (the speaker's, in the level check),
//   line: { channel, db } what the sweep that plays has shown so far,
//   last: the sweep before it, heard: [{ what, db }] what is done }
// what: { kind: before | neutral | axis | again | sub | suggestion | now,
//   axis, level, high, low }
// session: {
//   at, name, input, volume, level (of the sweeps), cal, target: { id, name },
//   original: the user's EQ values before it, fixed: the EQ fields the fit
//   leaves alone, positions: [core/tune/fit.js], moved (dB between the first and
//   last neutral sweep), sub: null or { high, low, inverted, gain, tried: [the
//   same, and rms] }, results: every swept EQ, the user's own first: [{ kind,
//   axis, level, levels, values, fixed, db, predicted, rms }], best: an index }
// selected: the result to look at, or -1 for the best.
// restore: while test settings are on the speaker, { values, tests, volume }:
//   the user's EQ and the settings that are tested; volume: null or { mine,
//   tests }, the same for the volume. It is saved, so a shell that
//   dies during a run puts the EQ back at the next start (effects/tune.js).
var E = require("../events.js").E
var curves = require("../tune/curves.js")
var session = require("../tune/session.js")

var MAX_POSITIONS = 20
var MAX_RESULTS = 80

function initial() {
  return {
    loaded: false,
    // status: idle | looking | ok | failed; effects: apps that are on and can
    // change what plays (EasyEffects …). A sink's own filters are in its entry.
    devices: { status: "idle", sources: [], sinks: [], effects: [], numpy: true, error: null },
    cal: { status: "none", info: null, error: null },                                // status: none | reading | ok | failed
    ownTarget: null,                                                                 // { name, db }
    targetError: null,
    run: null, failure: null, session: null, selected: -1, restore: null,
    file: null                                    // the last export or import: { what, status: busy | ok | failed, path, error }
  }
}

function set(slice, patch) { return Object.assign({}, slice, patch) }
function isObject(v) { return !!v && typeof v === "object" && !Array.isArray(v) }
function objects(list, most) { return Array.isArray(list) ? list.filter(isObject).slice(0, most) : [] }

function texts(list) { return Array.isArray(list) ? list.filter(function (x) { return typeof x === "string" }).slice(0, 10) : [] }

function problem(answer) {
  return Object.assign({}, answer, { error: String(answer.error || "failed"), text: String(answer.text || "").slice(0, 400) })
}

// A saved session with everything the views and the fit rely on, or null.
function validSession(s) {
  if (!isObject(s) || !isObject(s.original) || !isObject(s.fixed) || !isObject(s.target)) return null
  function good(p) {
    return isObject(p.levels) && curves.isCurve(p.neutral) && isObject(p.effects)
      && (p.correction === null || (isObject(p.correction) && isObject(p.correction.levels) && curves.isCurve(p.correction.db)))
      && Object.keys(p.effects).every(function (axis) {
        return Array.isArray(p.effects[axis]) && p.effects[axis].every(function (e) { return isObject(e) && curves.isCurve(e.db) })
      })
  }
  var positions = objects(s.positions, MAX_POSITIONS)
  var results = objects(s.results, MAX_RESULTS)
  if (positions.length === 0 || !positions.every(good) || results.length === 0) return null
  if (!results.every(function (r) {
    return isObject(r.levels) && isObject(r.values) && isObject(r.fixed) && curves.isCurve(r.db) && typeof r.rms === "number"
      && (r.predicted === null || curves.isCurve(r.predicted))
  })) return null
  return Object.assign({}, s, {
    positions: positions, results: results, best: results[s.best] ? s.best : -1,
    sub: isObject(s.sub) && Array.isArray(s.sub.tried) ? s.sub : null
  })
}

function validVolume(v) {
  function number(x) { return typeof x === "number" && x >= 0 && x <= 100 }
  return isObject(v) && number(v.mine) && Array.isArray(v.tests) ? { mine: v.mine, tests: v.tests.filter(number) } : null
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
    restore: isObject(r) && isObject(r.values) && Array.isArray(r.tests)
      ? { values: r.values, tests: r.tests.filter(isObject), volume: validVolume(r.volume) } : null
  })
}

// What an export writes. calibration.json itself can be imported too.
function toExportText(slice) {
  return JSON.stringify({ kefNow: "measurement", version: 1, session: slice.session, ownTarget: slice.ownTarget }) + "\n"
}

function imported(slice, event) {
  var f = isObject(event.file) ? event.file : {}
  var s = validSession(f.session)
  if (!s) return set(slice, { file: { what: "import", status: "failed", path: slice.file ? slice.file.path : "", error: { error: "notMeasurement", text: "" } } })
  var own = !slice.ownTarget && isObject(f.ownTarget) && curves.isCurve(f.ownTarget.db)
    ? { name: String(f.ownTarget.name || "").slice(0, 60), db: f.ownTarget.db } : slice.ownTarget
  return set(slice, { session: s, selected: -1, ownTarget: own, failure: null, file: { what: "import", status: "ok", path: slice.file ? slice.file.path : "", error: null } })
}

function toFileText(slice) {
  return JSON.stringify({ version: 1, restore: slice.restore, ownTarget: slice.ownTarget, session: slice.session }) + "\n"
}

// A part of the sweep that plays: it goes on where the last part ended.
function live(run, event) {
  var line = run.line
  if (event.from === 0) {
    return set(run, { line: { channel: event.channel, db: event.db }, last: line && line.db.length >= 200 ? line.db : run.last })
  }
  if (!line || event.from !== line.db.length) return run
  return set(run, { line: { channel: line.channel, db: line.db.concat(event.db).slice(0, curves.POINTS) } })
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
      ? { status: "ok", sources: objects(a.sources, 50), sinks: objects(a.sinks, 50), effects: texts(a.effects),
        numpy: a.numpy !== false, error: null }
      : { status: "failed", sources: [], sinks: [], effects: [], numpy: true, error: problem(a) } })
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
      run: { kind: event.kind, phase: "ready", step: 0, total: 0, channel: "", left: 0, retry: 0, volume: -1,
        parts: [], part: -1, line: null, last: null, heard: [] },
      failure: null
    })
  case E.TUNE_RESTORE:
    return set(slice, { restore: event.restore })
  case E.TUNE_PROGRESS:
    return slice.run ? set(slice, { run: set(slice.run, event.run) }) : slice
  case E.TUNE_LIVE:
    return slice.run ? set(slice, { run: live(slice.run, event) }) : slice
  case E.TUNE_HEARD:
    if (!slice.run) return slice
    return set(slice, { run: set(slice.run, {
      heard: slice.run.heard.concat([{ what: event.what, db: event.db }]).slice(-MAX_RESULTS),
      parts: slice.run.parts.map(function (p, i) { return i === slice.run.part ? set(p, { done: true, rms: event.rms }) : p })
    }) })
  case E.TUNE_SESSION:
    return set(slice, { session: event.session, selected: -1 })
  case E.UI_TUNE_SELECT:
    return slice.session && slice.session.results[event.id] ? set(slice, { selected: event.id }) : slice
  case E.UI_TUNE_DELETE:
    var left = slice.session && !slice.run ? session.without(slice.session, event.id) : slice.session
    return left === slice.session ? slice : set(slice, { session: left, selected: -1, file: null })
  case E.UI_TUNE_DELETE_ALL:
    return slice.run ? slice : set(slice, { session: null, selected: -1, failure: null, file: null })
  case E.UI_TUNE_EXPORT:
  case E.UI_TUNE_IMPORT:
    if (slice.run) return slice
    return set(slice, { file: { what: event.type === E.UI_TUNE_EXPORT ? "export" : "import", status: "busy", path: String(event.path || ""), error: null } })
  case E.TUNE_FILE:
    if (slice.run) return set(slice, { file: null })
    if (!a.ok) return set(slice, { file: { what: event.what, status: "failed", path: slice.file ? slice.file.path : "", error: problem(a) } })
    if (event.what === "import") return imported(slice, event)
    return set(slice, { file: { what: "export", status: "ok", path: String(a.path || ""), error: null } })
  case E.TUNE_ENDED:
    return set(slice, { run: null, failure: event.failure ? problem(event.failure) : null, restore: event.restored ? null : slice.restore })
  }
  return slice
}

module.exports = { key: "tune", initial: initial, reduce: reduce, toFileText: toFileText, toExportText: toExportText }
