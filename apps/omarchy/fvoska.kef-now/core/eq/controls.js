// The EQ controls: which exist, how they are named and what they accept. A
// control the speaker's EQ block has no field for is left out.
var profile = require("./profile.js")

// kind: "level" (a number, with an optional on/off field), "switch", "choice".
var CONTROLS = [
  { id: "desk", group: "placement", kind: "level", on: "deskMode", field: "deskModeSetting", unit: "dB" },
  { id: "wall", group: "placement", kind: "level", on: "wallMode", field: "wallModeSetting", unit: "dB" },
  { id: "treble", group: "tone", kind: "level", field: "trebleAmount", unit: "dB" },
  { id: "bass", group: "tone", kind: "choice", field: "bassExtension" },
  { id: "phase", group: "tone", kind: "switch", field: "phaseCorrection" },
  { id: "balance", group: "tone", kind: "level", field: "balance", unit: "" },
  { id: "subOut", group: "sub", kind: "switch", field: "subwooferOut" },
  { id: "subLowPass", group: "sub", kind: "level", field: "subOutLPFreq", unit: "Hz" },
  { id: "highPass", group: "sub", kind: "level", on: "highPassMode", field: "highPassModeFreq", unit: "Hz" },
  { id: "subGain", group: "sub", kind: "level", field: "subwooferGain", unit: "dB" },
  { id: "subPolarity", group: "sub", kind: "choice", field: "subwooferPolarity" }
]
var GROUPS = ["placement", "tone", "sub"]

// The settings calibration changes. Neutral is the plain speaker: everything
// else stays as the user has it.
var TUNED = {
  desk: { fields: ["deskMode", "deskModeSetting"], neutral: { deskMode: false } },
  wall: { fields: ["wallMode", "wallModeSetting"], neutral: { wallMode: false } },
  treble: { fields: ["trebleAmount"], neutral: { trebleAmount: 0 } },
  bass: { fields: ["bassExtension"], neutral: { bassExtension: "standard" } }
}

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
  }
  return 0
}

function onlyTuned(values) {
  var out = {}
  for (var axis in TUNED) TUNED[axis].fields.forEach(function (f) { if (f in values) out[f] = values[f] })
  return out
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

function choiceKey(field, value) {
  return profile.CHOICES[field].indexOf(value) >= 0 ? { key: "eq." + field + "." + value } : { text: String(value) }
}

// The rows of the window for these values: [{ group, rows }]. only: control
// ids (the calibrated settings), or null for all.
function rows(values, ranges, only) {
  return GROUPS.map(function (g) {
    return {
      group: g,
      rows: CONTROLS.filter(function (c) {
        return c.group === g && c.field in values && (!only || only.indexOf(c.id) >= 0)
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
        } else if (c.kind === "choice") {
          var list = profile.CHOICES[c.field].slice()
          if (list.indexOf(v) < 0) list.push(v)
          row.options = list.map(function (o) { return { value: o, label: choiceKey(c.field, o) } })
        }
        return row
      })
    }
  }).filter(function (g) { return g.rows.length > 0 })
}

module.exports = {
  CONTROLS: CONTROLS, TUNED: TUNED, neutral: neutral, axisValues: axisValues, axisLevel: axisLevel,
  onlyTuned: onlyTuned, snap: snap, clean: clean, rows: rows, choiceKey: choiceKey, number: number
}
