// The fans slice: the PC's fans that can be quiet during a calibration
// (bin/kef-now-fans), and how the last one went.
// helper: "" (not asked yet) | ok | missing | old; list: [{ id, connector, rpm }]
// held: the ids that are slowed down now
// last: null, or { held: [ids], problem, early, back }
//   problem: why they were not slowed down (""), early: why they came back
//   before the end (""), back: null while they are on their way, then
//   { ok, slow: [ids], full: [ids] }
var E = require("../events.js").E

function initial() { return { helper: "", list: [], held: [], last: null } }
function set(slice, patch) { return Object.assign({}, slice, patch) }
function ids(v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === "string" }).slice(0, 20) : [] }

function reduce(slice, event) {
  switch (event.type) {
  case E.FANS_LISTED: {
    var a = event.answer || {}
    var list = (Array.isArray(a.fans) ? a.fans : []).filter(function (f) { return f && typeof f.id === "string" && typeof f.rpm === "number" })
    return set(slice, { helper: String(a.helper || ""), list: list.slice(0, 20) })
  }
  case E.TUNE_STARTED: return slice.last === null ? slice : set(slice, { last: null })
  case E.FANS_HELD: return set(slice, { held: ids(event.ids), last: { held: ids(event.ids), problem: "", early: "", back: null } })
  case E.FANS_PROBLEM: return set(slice, { last: { held: [], problem: String(event.error), early: "", back: null } })
  case E.FANS_RELEASED: return set(slice, { held: [], last: slice.last ? set(slice.last, { early: event.early || "" }) : null })
  case E.FANS_RESTORED:
    return slice.last ? set(slice, { last: set(slice.last, { back: { ok: event.ok === true, slow: ids(event.slow), full: ids(event.full) } }) }) : slice
  }
  return slice
}

module.exports = { key: "fans", initial: initial, reduce: reduce }
