// The settings slice: ~/.config/kef-now/settings.json as state. Reading the
// file and a UI patch use the same field rules; a field that fails its rule
// is the default when read, and left unchanged when patched.
// roon.mediaZone: the name of the zone bin/roon-mpris gives the media keys ("":
// none). That service reads the file itself; the core only keeps the value.
// savedText: the text of our last save that worked ("" if none since the
// last read). A settings/read of that same text is our own write read back,
// not a hand edit: it changes nothing, so a UI change made since stays.
var Model = require("../../Model.js")
var E = require("../events.js").E
var validate = require("../validate.js")

function initial() {
  return {
    loaded: false, host: "", volumeStep: Model.defaultStep, limitMin: -1, limitMax: -1,
    cliamp: true, barCover: true,
    mass: { url: "", player: "" },
    roon: { enabled: false, address: "", zone: "", mediaZone: "" },
    // Room calibration: mic and output by their sound names ("": found by
    // assumptions.json's micMatch and outputMatch), the mic's file, the target;
    // sub: the subwoofer is calibrated too, when there is one; volume: the
    // speaker's while it is measured (-1: as it is, turned up when too quiet).
    calibration: { mic: "", output: "", file: "", target: "harman", sub: true, volume: -1 },
    // What is set here goes to all of the speaker's inputs, which each have an
    // EQ of their own.
    sameEq: true,
    // The PC's fans during a calibration: chosen: { "nct6797:3": { name, mode:
    // keep | min | off, percent (of min) } }. A fan that is not in it is kept.
    fans: { quiet: false, chosen: {} },
    savedText: ""
  }
}

// Field rules: each gives the value to keep, or undefined if it is not valid.
// The typed fields: core/validate.js (null there is "not valid").
function orUndefined(v) { return v === null ? undefined : v }
function host(v) { return orUndefined(validate.host(v)) }
function step(v) { return Model.clampStep(v === undefined ? Model.defaultStep : v) }
function limit(v) { return typeof v === "number" && v >= 0 ? Math.round(v) : -1 }
function onUnlessFalse(v) { return v !== false }
function massUrl(v) { return orUndefined(validate.massUrl(v)) }
function id200(v) { return typeof v === "string" ? v.slice(0, 200) : undefined }
function name300(v) { return typeof v === "string" ? v.slice(0, 300) : undefined }
function path(v) { return typeof v === "string" && (v === "" || (v.charAt(0) === "/" && v.length <= 1000)) ? v : undefined }
function target(v) { return ["flat", "harman", "bk", "file"].indexOf(v) >= 0 ? v : undefined }
function onIfTrue(v) { return v === true }
// The whole list at once; what is not a fan's id and setting is left out.
function chosenFans(v) {
  if (!isObject(v)) return undefined
  var out = {}
  Object.keys(v).slice(0, 20).forEach(function (id) {
    var f = v[id]
    if (!/^nct6[0-9a-z]{1,10}:[1-9]$/.test(id) || !isObject(f) || ["keep", "min", "off"].indexOf(f.mode) < 0) return
    var p = typeof f.percent === "number" && f.percent >= 1 && f.percent <= 100 ? Math.round(f.percent) : 30
    out[id] = { name: typeof f.name === "string" ? f.name.slice(0, 60) : "", mode: f.mode, percent: p }
  })
  return out
}
function roonAddress(v) { return orUndefined(validate.roonAddress(v)) }

var rules = {
  host: host, volumeStep: step, limitMin: limit, limitMax: limit, cliamp: onUnlessFalse, barCover: onUnlessFalse,
  mass: { url: massUrl, player: id200 },
  roon: { enabled: onIfTrue, address: roonAddress, zone: id200, mediaZone: id200 },
  calibration: { mic: name300, output: name300, file: path, target: target, sub: onUnlessFalse, volume: limit },
  sameEq: onUnlessFalse,
  fans: { quiet: onIfTrue, chosen: chosenFans }
}

function isObject(v) { return !!v && typeof v === "object" && !Array.isArray(v) }

// Applies `patch` to `base` by `rule`, one nested object at a time.
// Missing keys and values that fail their rule keep the base value.
function merge(base, patch, rule) {
  var out = {}
  for (var k in base) {
    var r = rule[k]
    var has = isObject(patch) && Object.prototype.hasOwnProperty.call(patch, k)
    if (typeof r === "function") {
      var v = has ? r(patch[k]) : undefined
      out[k] = v === undefined ? base[k] : v
    } else if (r) {
      out[k] = merge(base[k], has ? patch[k] : undefined, r)
    } else {
      out[k] = base[k]
    }
  }
  return out
}

// The file uses "musicAssistant"; the state uses "mass".
function parse(text) {
  var s = {}
  try { s = JSON.parse(text || "{}") } catch (e) { s = {} }
  if (!isObject(s)) s = {}
  var fields = {
    host: s.host, volumeStep: s.volumeStep, limitMin: s.limitMin, limitMax: s.limitMax,
    cliamp: s.cliamp, barCover: s.barCover, mass: s.musicAssistant, roon: s.roon, calibration: s.calibration, sameEq: s.sameEq, fans: s.fans
  }
  // Every key is present, so a missing field gets its rule's value for
  // undefined (-1 for a limit, the default step), else the default.
  var out = merge(initial(), fields, rules)
  out.loaded = true
  return out
}

// settings.json text, in today's format: same keys, same order, 2-space
// indent and a final newline.
function toFileText(st) {
  var file = {
    host: st.host, volumeStep: st.volumeStep, limitMin: st.limitMin, limitMax: st.limitMax,
    cliamp: st.cliamp, barCover: st.barCover,
    musicAssistant: { url: st.mass.url, player: st.mass.player },
    roon: { enabled: st.roon.enabled, address: st.roon.address, zone: st.roon.zone, mediaZone: st.roon.mediaZone },
    calibration: { mic: st.calibration.mic, output: st.calibration.output, file: st.calibration.file, target: st.calibration.target,
      sub: st.calibration.sub, volume: st.calibration.volume },
    sameEq: st.sameEq,
    fans: { quiet: st.fans.quiet, chosen: st.fans.chosen }
  }
  return JSON.stringify(file, null, 2) + "\n"
}

// Keeps the old object when nothing changed, so views do not update for nothing.
function same(a, b) {
  return a.loaded === b.loaded && a.savedText === b.savedText && toFileText(a) === toFileText(b)
}

// A limit typed or switched in the Settings window: the lowest stays under
// the highest, both within the speaker's maximum (Model.editLimit).
function editLimit(slice, event, state) {
  if (event.which !== "min" && event.which !== "max") return slice
  var r = Model.editLimit({ min: slice.limitMin, max: slice.limitMax }, event.which, event.value,
    state ? state.speaker.maxVolume : 100)
  return merge(slice, { limitMin: r.min, limitMax: r.max }, rules)
}

function reduce(slice, event, state) {
  var next = slice
  if (event.type === E.SETTINGS_READ) {
    if (slice.savedText !== "" && event.text === slice.savedText) return slice
    next = parse(event.text)
  } else if (event.type === E.SETTINGS_SAVED) {
    if (event.ok && typeof event.text === "string") next = Object.assign({}, slice, { savedText: event.text })
  } else if (event.type === E.SETTINGS_MISSING) next = parse("")
  else if (event.type === E.UI_SETTINGS_CHANGED) next = merge(slice, event.patch, rules)
  else if (event.type === E.UI_LIMIT_EDITED) next = editLimit(slice, event, state)
  return same(slice, next) ? slice : next
}

module.exports = { key: "settings", initial: initial, reduce: reduce, toFileText: toFileText }
