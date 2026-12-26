// The EQ controls: which exist, how they are named and what they accept. A
// control the speaker's EQ block has no field for is left out.
var profile = require("./profile.js")
var presets = require("./sub-presets.js")

// kind: "level" (a number, with an optional on/off field), "switch",
// "choice" (a few options), "list" (many). shown(values): only then.
var CONTROLS = [
  { id: "desk", group: "placement", kind: "level", on: "deskMode", field: "deskModeSetting", unit: "dB" },
  { id: "wall", group: "placement", kind: "level", on: "wallMode", field: "wallModeSetting", unit: "dB" },
  { id: "treble", group: "tone", kind: "level", field: "trebleAmount", unit: "dB" },
  { id: "bass", group: "tone", kind: "choice", field: "bassExtension" },
  { id: "phase", group: "tone", kind: "switch", field: "phaseCorrection" },
  { id: "balance", group: "tone", kind: "level", field: "balance", unit: "" },
  { id: "subCount", group: "sub", kind: "choice", field: "subwooferCount" },
  { id: "subOut", group: "sub", kind: "switch", field: "subwooferOut", shown: function (v) { return !("subwooferCount" in v) } },
  { id: "subPreset", group: "sub", kind: "list", field: "subwooferPreset", shown: subOn },
  { id: "subAdapter", group: "sub", kind: "switch", field: "isKW1", shown: subOn },
  { id: "subStereo", group: "sub", kind: "switch", field: "subEnableStereo", shown: function (v) { return v.subwooferCount === 2 } },
  { id: "sub", group: "sub", kind: "level", field: "subwooferGain", unit: "dB", shown: subOn },
  { id: "subLowPass", group: "sub", kind: "level", field: "subOutLPFreq", unit: "Hz", shown: subOn },
  { id: "highPass", group: "sub", kind: "level", on: "highPassMode", field: "highPassModeFreq", unit: "Hz" },
  { id: "subPolarity", group: "sub", kind: "choice", field: "subwooferPolarity", shown: subOn }
]

// A subwoofer is in use. The speaker's sub output is on by default, also
// without a sub, so the number of subs decides when the speaker has it.
function subOn(values) {
  if (values.subwooferOut === false) return false
  return "subwooferCount" in values ? values.subwooferCount > 0 : values.subwooferOut === true
}
var GROUPS = ["placement", "tone", "sub"]

// The settings calibration changes. Neutral is the plain speaker: everything
// else stays as the user has it.
var TUNED = {
  desk: { fields: ["deskMode", "deskModeSetting"], neutral: { deskMode: false } },
  wall: { fields: ["wallMode", "wallModeSetting"], neutral: { wallMode: false } },
  treble: { fields: ["trebleAmount"], neutral: { trebleAmount: 0 } },
  bass: { fields: ["bassExtension"], neutral: { bassExtension: "standard" } },
  sub: { fields: ["subwooferGain"], neutral: {} }
}
// What the subwoofer part of calibration changes besides the sub's level.
var CROSSOVER = ["subwooferPolarity", "subOutLPFreq", "highPassMode", "highPassModeFreq", "subwooferPreset"]

function neutral() {
  var out = {}
  for (var axis in TUNED) Object.assign(out, TUNED[axis].neutral)
  return out
}

// The EQ fields that put `axis` at `level`. Desk and wall mode at 0 are off.
function axisValues(axis, level) {
  switch (axis) {
  case "desk": return level === 0 ? { deskMode: false } : { deskMode: true, deskModeSetting: level }
  case "wall": return level === 0 ? { wallMode: false } : { wallMode: true, wallModeSetting: level }
  case "treble": return { trebleAmount: level }
  case "bass": return { bassExtension: level }
  case "sub": return { subwooferGain: level }
  }
  return {}
}

// The other way: where `values` puts `axis`.
function axisLevel(axis, values) {
  switch (axis) {
  case "desk": return values.deskMode ? values.deskModeSetting || 0 : 0
  case "wall": return values.wallMode ? values.wallModeSetting || 0 : 0
  case "treble": return values.trebleAmount || 0
  case "bass": return values.bassExtension || "standard"
  case "sub": return values.subwooferGain || 0
  }
  return 0
}

function pickFields(values, fields) {
  var out = {}
  fields.forEach(function (f) { if (f in values) out[f] = values[f] })
  return out
}
var TUNED_FIELDS = Object.keys(TUNED).reduce(function (list, axis) { return list.concat(TUNED[axis].fields) }, [])
function onlyTuned(values) { return pickFields(values, TUNED_FIELDS) }
// Everything calibration may change: what goes back when it stops.
function changeable(values) { return pickFields(values, TUNED_FIELDS.concat(CROSSOVER)) }

// What a change by hand brings with it, as in KEF Connect: a preset has its own
// crossover and level, and a crossover set by hand is no longer the preset's.
// Fields that are in the change themselves are left as they are.
function follow(patch, values, model) {
  var now = Object.assign({}, values, patch)
  var out = {}
  if ("subwooferCount" in patch) out.subwooferOut = patch.subwooferCount > 0
  var again = "subwooferPreset" in patch || (("subwooferCount" in patch || "isKW1" in patch) && now.subwooferPreset !== "custom")
  if (again && "subwooferPreset" in values) Object.assign(out, presets.apply(now.subwooferPreset, now, model))
  else if ("subwooferPreset" in values && Object.keys(patch).some(function (k) { return k === "subwooferGain" || k === "subOutLPFreq" || k === "highPassModeFreq" }))
    out.subwooferPreset = "custom"
  return Object.assign(out, patch)
}

function clamp(v, r) { return Math.min(Math.max(v, r[0]), r[1]) }

// `v` within the range and on its steps. Frequencies may lie between steps:
// KEF's subwoofer presets use 47.5 and 62.5.
function snap(field, v, ranges) {
  var r = ranges[field]
  if (!r) return v
  var step = /Freq$/.test(field) ? 0.5 : r[2]
  return Math.round(clamp(r[0] + Math.round((v - r[0]) / step) * step, r) * 1000) / 1000
}

// What of `patch` can be written: known to this speaker, the right type, in range.
function clean(patch, values, ranges) {
  var out = {}
  for (var k in patch || {}) {
    if (!(k in values) || !profile.valid(k, patch[k])) continue
    out[k] = typeof patch[k] === "number" ? snap(k, patch[k], ranges) : patch[k]
  }
  return out
}

function number(v, digits) { return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(digits) }

// A value as the window shows it.
function format(c, v) {
  if (c.unit === "dB") return number(v, Math.round(v * 10) === v * 10 ? 1 : 2) + " dB"
  if (c.unit === "Hz") return String(v) + " Hz"
  return number(v, 0)
}

function choices(field) { return field === "subwooferCount" ? [0, 1, 2] : profile.CHOICES[field] }
function choiceKey(field, value) {
  return choices(field).indexOf(value) >= 0 ? { key: "eq." + field + "." + value } : { text: String(value) }
}

// The rows of the window for these values: [{ group, rows }]. only: control
// ids (the calibrated settings), or null for all.
function rows(values, ranges, only) {
  return GROUPS.map(function (g) {
    return {
      group: g,
      rows: CONTROLS.filter(function (c) {
        return c.group === g && c.field in values && (!only || only.indexOf(c.id) >= 0) && (!c.shown || c.shown(values))
      }).map(function (c) {
        var v = values[c.field]
        var row = { id: c.id, kind: c.kind, field: c.field, value: v, on: true, onField: "" }
        if (c.on && c.on in values) { row.onField = c.on; row.on = values[c.on] }
        if (c.kind === "level") {
          var r = ranges[c.field] || [v, v, 1]
          row.from = r[0]
          row.to = r[1]
          row.step = r[2]
          row.text = format(c, v)
        } else if (c.kind === "choice" || c.kind === "list") {
          var list = choices(c.field).slice()
          if (list.indexOf(v) < 0) list.push(v)
          row.options = list.map(function (o) { return { value: o, label: choiceKey(c.field, o) } })
        }
        return row
      })
    }
  }).filter(function (g) { return g.rows.length > 0 })
}

module.exports = {
  choices: choices, format: format,
  CONTROLS: CONTROLS, TUNED: TUNED, neutral: neutral, axisValues: axisValues, axisLevel: axisLevel,
  onlyTuned: onlyTuned, changeable: changeable, CROSSOVER: CROSSOVER, subOn: subOn, follow: follow, snap: snap, clean: clean, rows: rows, choiceKey: choiceKey, number: number
}
