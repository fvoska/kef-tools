// The settings slice: ~/.config/kef-now/settings.json as state. Reading the
// file and a UI patch use the same field rules; a field that fails its rule
// is the default when read, and left unchanged when patched.
var Model = require("../../Model.js")
var E = require("../events.js").E

function initial() {
  return {
    loaded: false, host: "", volumeStep: Model.defaultStep, limitMin: -1, limitMax: -1,
    cliamp: true, barCover: true,
    mass: { url: "", player: "" },
    roon: { enabled: false, address: "", zone: "" }
  }
}

// Field rules: each gives the value to keep, or undefined if it is not valid.
function host(v) {
  if (typeof v !== "string") return undefined
  var h = v.trim()
  return h === "" || Model.isValidHost(h) ? h : undefined
}
function step(v) { return Model.clampStep(v === undefined ? Model.defaultStep : v) }
function limit(v) { return typeof v === "number" && v >= 0 ? Math.round(v) : -1 }
function onUnlessFalse(v) { return v !== false }
function massUrl(v) {
  if (typeof v !== "string") return undefined
  var u = v.trim().replace(/\/+$/, "")
  return u === "" || Model.isMassUrl(u) ? u : undefined
}
function id200(v) { return typeof v === "string" ? v.slice(0, 200) : undefined }
function onIfTrue(v) { return v === true }
function roonAddress(v) {
  if (typeof v !== "string") return undefined
  var a = v.trim()
  return a === "" || Model.isRoonAddress(a) ? a : undefined
}

var rules = {
  host: host, volumeStep: step, limitMin: limit, limitMax: limit, cliamp: onUnlessFalse, barCover: onUnlessFalse,
  mass: { url: massUrl, player: id200 },
  roon: { enabled: onIfTrue, address: roonAddress, zone: id200 }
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
    cliamp: s.cliamp, barCover: s.barCover, mass: s.musicAssistant, roon: s.roon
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
    roon: { enabled: st.roon.enabled, address: st.roon.address, zone: st.roon.zone }
  }
  return JSON.stringify(file, null, 2) + "\n"
}

// Keeps the old object when nothing changed, so views do not update for nothing.
function same(a, b) {
  return a.loaded === b.loaded && toFileText(a) === toFileText(b)
}

function reduce(slice, event) {
  var next = slice
  if (event.type === E.SETTINGS_READ) next = parse(event.text)
  else if (event.type === E.SETTINGS_MISSING) next = parse("")
  else if (event.type === E.UI_SETTINGS_CHANGED) next = merge(slice, event.patch, rules)
  return same(slice, next) ? slice : next
}

module.exports = { key: "settings", initial: initial, reduce: reduce, toFileText: toFileText }
