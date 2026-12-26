// The profiles slice: named EQ settings, newest first, with the curves of the
// measurement they came from (or none).
// { id, name, at, values: EQ fields, target, rms: { before, after }, curves: { before, after } }
//
// kefConnect: KEF Connect's own, as the speaker had them, newest first:
// { id: profileId, name, at, raw, values }. The app does not give the speaker
// those that no input uses, so each is remembered when it is seen.
var E = require("../events.js").E
var curves = require("../tune/curves.js")
var eqProfile = require("../eq/profile.js")

var MAX_PROFILES = 100
var MAX_NAME = 60

function initial() { return { loaded: false, list: [], kefConnect: [], damaged: false } }

function cleanName(v) { return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "" }

function valid(p) {
  if (!p || typeof p !== "object" || typeof p.id !== "string" || p.id === "" || cleanName(p.name) === "") return null
  var values = {}
  for (var k in p.values || {}) if (eqProfile.valid(k, p.values[k])) values[k] = p.values[k]
  if (Object.keys(values).length === 0) return null
  var c = p.curves || {}
  return {
    id: p.id.slice(0, 60), name: cleanName(p.name), at: typeof p.at === "number" ? p.at : 0, values: values,
    target: p.target && typeof p.target.id === "string" ? { id: p.target.id, name: String(p.target.name || "") } : null,
    rms: p.rms && typeof p.rms.before === "number" && typeof p.rms.after === "number" ? { before: p.rms.before, after: p.rms.after } : null,
    curves: curves.isCurve(c.before) && curves.isCurve(c.after) ? { before: c.before, after: c.after } : null
  }
}

// A whole block with an id and a name, or null.
function seen(raw, at) {
  var who = eqProfile.who(raw)
  if (who.id === "" || cleanName(who.name) === "" || !eqProfile.isWhole(raw) || JSON.stringify(raw).length > 5000) return null
  var p = eqProfile.decode({ type: "kefEqProfileV2", kefEqProfileV2: raw })
  return p ? { id: who.id, name: cleanName(who.name), at: typeof at === "number" ? at : 0, raw: raw, values: p.values } : null
}

function read(text) {
  var f = null
  var damaged = false
  try { f = JSON.parse(text || "{}") } catch (e) { damaged = true }
  var list = f && Array.isArray(f.profiles) ? f.profiles.map(valid).filter(function (p) { return p !== null }) : []
  var theirs = f && Array.isArray(f.kefConnect) ? f.kefConnect.map(function (x) { return x ? seen(x.raw, x.at) : null }).filter(function (p) { return p !== null }) : []
  return { loaded: true, list: list.slice(0, MAX_PROFILES), kefConnect: theirs.slice(0, MAX_PROFILES), damaged: damaged }
}

function toFileText(slice) { return JSON.stringify({ version: 1, profiles: slice.list,
    kefConnect: slice.kefConnect.map(function (p) { return { at: p.at, raw: p.raw } }) }, null, 1) + "\n" }

function reduce(slice, event) {
  var list = slice.list
  switch (event.type) {
  case E.PROFILES_READ:
    var next = read(event.text)
    return JSON.stringify(next) === JSON.stringify(slice) ? slice : next
  case E.PROFILE_ADDED:
    var p = valid(event.profile)
    return p ? Object.assign({}, slice, { list: [p].concat(list).slice(0, MAX_PROFILES) }) : slice
  case E.UI_PROFILE_RENAME:
    var name = cleanName(event.name)
    if (name === "") return slice
    return Object.assign({}, slice, { list: list.map(function (x) { return x.id === event.id ? Object.assign({}, x, { name: name }) : x }) })
  case E.UI_PROFILE_DELETE:
    return Object.assign({}, slice, { list: list.filter(function (x) { return x.id !== event.id }) })
  case E.PROFILE_SEEN:
    var one = seen(event.raw, event.at)
    return one ? Object.assign({}, slice, { kefConnect: [one].concat(slice.kefConnect.filter(function (x) { return x.id !== one.id })).slice(0, MAX_PROFILES) }) : slice
  case E.UI_PROFILE_FORGET:
    return Object.assign({}, slice, { kefConnect: slice.kefConnect.filter(function (x) { return x.id !== event.id }) })
  }
  return slice
}

module.exports = { key: "profiles", initial: initial, reduce: reduce, toFileText: toFileText, cleanName: cleanName }
