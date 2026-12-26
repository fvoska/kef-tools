// The speaker's EQ block. The speaker gives and takes the whole block, so a
// write is the block it gave last with only the touched fields changed: a
// field we do not know goes back as it came.
//
// Two formats (from pykefcontrol 1.0.2, MIT, github.com/N0ciple/pykefcontrol):
//   v2, type kefEqProfileV2: flat, values in dB and Hz.
//   v1, type kefEqProfile: the settings are under dspInfo, and numbers are
//   positions in fixed lists.
// `values` always has the v2 names, in dB and Hz, whatever the speaker uses.

var PRESETS = require("./sub-presets.js").PRESETS

var BOOLS = ["deskMode", "wallMode", "phaseCorrection", "highPassMode", "subwooferOut", "isKW1", "subEnableStereo"]
var NUMBERS = ["deskModeSetting", "wallModeSetting", "trebleAmount", "balance", "highPassModeFreq", "subOutLPFreq", "subwooferGain",
  "subwooferCount"]
var CHOICES = { bassExtension: ["less", "standard", "extra"], subwooferPolarity: ["normal", "inverted"], subwooferPreset: PRESETS }

function grid(from, step, count) {
  var out = []
  for (var i = 0; i < count; i++) out.push(from + i * step)
  return out
}

var V1_LISTS = {
  balance: grid(-30, 1, 61),
  deskModeSetting: grid(-10, 0.5, 21),
  wallModeSetting: grid(-10, 0.5, 21),
  trebleAmount: [-3, -2.5, -2, -1.5, -1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3],
  highPassModeFreq: grid(50, 5, 15),
  subOutLPFreq: grid(40, 5, 43),
  subwooferGain: grid(-10, 1, 21)
}

function isObject(v) { return !!v && typeof v === "object" && !Array.isArray(v) }

function nearest(list, value) {
  var best = 0
  for (var i = 1; i < list.length; i++) if (Math.abs(list[i] - value) < Math.abs(list[best] - value)) best = i
  return best
}

// Is `v` a value `field` can have (its type; the range is controls.js's)?
function valid(field, v) {
  if (BOOLS.indexOf(field) >= 0) return typeof v === "boolean"
  if (field === "subwooferCount") return v === 0 || v === 1 || v === 2
  if (NUMBERS.indexOf(field) >= 0) return typeof v === "number" && isFinite(v)
  // A choice the speaker gives that we do not know is kept and shown as it is.
  if (CHOICES[field]) return typeof v === "string" && v !== "" && v.length <= 40
  return false
}

// A getData value (already unwrapped from its list) → { version, type, raw,
// values }, or null when it is not an EQ block. A field the speaker does not
// give, or gives in a form we do not know, is not in `values`.
function decode(envelope) {
  if (!isObject(envelope) || typeof envelope.type !== "string") return null
  var raw = envelope[envelope.type]
  if (!isObject(raw)) return null
  var v1 = isObject(raw.dspInfo)
  var from = v1 ? raw.dspInfo : raw
  var values = {}
  BOOLS.concat(NUMBERS, Object.keys(CHOICES)).forEach(function (k) {
    var v = from[k]
    if (v1 && V1_LISTS[k]) v = V1_LISTS[k][v]
    if (valid(k, v)) values[k] = v
  })
  if (Object.keys(values).length === 0) return null
  return { version: v1 ? 1 : 2, type: envelope.type, raw: raw, values: values }
}

// The block to send: `profile` (from decode) with `patch` in it. A field the
// speaker did not give is left out.
function encode(profile, patch, nullFields) {
  var fields = {}
  for (var k in patch) {
    if (!(k in profile.values) || !valid(k, patch[k])) continue
    fields[k] = profile.version === 1 && V1_LISTS[k] ? nearest(V1_LISTS[k], patch[k]) : patch[k]
  }
  var raw = {}
  if (profile.version === 2) (nullFields || []).forEach(function (n) { if (!(n in profile.raw)) raw[n] = null })
  Object.assign(raw, profile.raw)
  if (profile.version === 1) raw.dspInfo = Object.assign({}, profile.raw.dspInfo, fields)
  else Object.assign(raw, fields)
  var out = { type: profile.type }
  out[profile.type] = raw
  return out
}

// JSON text with a decimal point in `fields` (-3 → -3.0). JavaScript has one
// kind of number; the speaker's side may not.
function withDecimals(json, fields) {
  if (!fields || fields.length === 0) return json
  var names = fields.filter(function (f) { return /^\w+$/.test(f) }).join("|")
  return names === "" ? json : json.replace(new RegExp('"(' + names + ')":(-?\\d+)(?=[,}])', "g"), '"$1":$2.0')
}

function sameNumber(a, b) { return Math.abs(a - b) < 1e-6 }
// Does `values` have everything in `patch`?
function has(values, patch) {
  return Object.keys(patch).every(function (k) {
    return typeof patch[k] === "number" ? sameNumber(values[k], patch[k]) : values[k] === patch[k]
  })
}

// The KEF Connect profile a block belongs to. The speaker's own has neither.
function who(raw) {
  function text(v) { return typeof v === "string" ? v.slice(0, 100) : "" }
  return { id: text(raw && raw.profileId), name: text(raw && raw.profileName) }
}
// Do two inputs share one profile, so that a change to it is for both? Those
// without a name do not: an LSX II LT had four, with three different EQs.
function shared(a, b) {
  var x = who(a)
  return (x.id !== "" || x.name !== "") && sameProfile(a, b)
}
// The flat format, which the inputs have too.
function isWhole(raw) { return isObject(raw) && !isObject(raw.dspInfo) }
function sameProfile(a, b) {
  var x = who(a)
  var y = who(b)
  return x.id !== "" || y.id !== "" ? x.id === y.id : x.name === y.name
}

// The whole of another block in place of `profile`, for its input.
function replace(profile, raw) {
  var out = { type: profile.type }
  out[profile.type] = Object.assign({}, profile.raw, raw)
  return out
}

// getRows of the speaker's inputs → [{ input, raw, values }]. A row we cannot
// read is left out.
function parseInputs(json, path) {
  var rows = json && Array.isArray(json.rows) ? json.rows.slice(0, 40) : []
  return rows.map(function (row) {
    var at = row && typeof row.path === "string" && row.path.indexOf(path + "/") === 0 ? row.path.slice(path.length + 1) : ""
    var p = /^\w{1,40}$/.test(at) ? decode(row.value) : null
    return p && p.version === 2 ? { input: at, raw: p.raw, values: p.values } : null
  }).filter(function (x) { return x !== null })
}

// What of `want` differs from `have` (only fields both know).
function diff(have, want) {
  var out = {}
  for (var k in want) {
    if (!(k in have)) continue
    var one = {}
    one[k] = want[k]
    if (!has(have, one)) out[k] = want[k]
  }
  return out
}

// The ranges in a getRows answer of eqRangesPath: { field: [from, to, step] }.
function parseRanges(json) {
  var rows = isObject(json) ? json.rows : json
  var out = {}
  if (!Array.isArray(rows)) return out
  rows.slice(0, 200).forEach(function (row) {
    if (!isObject(row) || NUMBERS.indexOf(row.name) < 0 || !isObject(row.descriptor)) return
    var r = row.descriptor.range
    if (!isObject(r) || typeof r.min !== "number" || typeof r.max !== "number" || !(r.max > r.min)) return
    out[row.name] = [r.min, r.max, typeof r.step === "number" && r.step > 0 ? r.step : 1]
  })
  return out
}

module.exports = {
  who: who, isWhole: isWhole, sameProfile: sameProfile, shared: shared, replace: replace, parseInputs: parseInputs,
  decode: decode, encode: encode, withDecimals: withDecimals, has: has, diff: diff, valid: valid,
  parseRanges: parseRanges, CHOICES: CHOICES, NUMBERS: NUMBERS, BOOLS: BOOLS
}
