// The scenes render.qml draws, as JSON: events for the real core. The
// measurement is a whole calibration of the simulated speaker and room.
const fs = require("node:fs")
const path = require("node:path")
const { E } = require("../../core/events.js")
const { runCalibration } = require("../helpers/calibration.js")
const { plainEq } = require("../helpers/fake-speaker.js")

const done = runCalibration({ speaker: { eq: { deskMode: true, deskModeSetting: -8, trebleAmount: 2 } }, room: { seed: 4 } })
const text = (o) => JSON.stringify(o)
const eq = (fields) => ({ type: E.EQ_READ, profile: { version: 2, type: "kefEqProfileV2", raw: Object.assign(plainEq(), fields),
  values: (() => { const v = Object.assign(plainEq(), fields); for (const k of ["profileName", "profileId", "later"]) delete v[k]; return v })() } })
const start = [
  { type: E.SETTINGS_READ, text: text({ host: "kef.local" }) },
  { type: E.SPEAKER_CONNECTING, generation: 1 }, { type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q" },
  { type: E.SPEAKER_READ, generation: 1, path: "settings:/deviceName", value: { type: "string_", string_: "KEF LSX II LT" }, at: 0 },
  { type: E.UI_EQ_OPEN },
  { type: E.TUNE_DEVICES, answer: { ok: true, numpy: true, sources: [{ name: "umik", label: "Umik-1  Gain: 18dB Analog Stereo", match: true }], sinks: [{ name: "kef", label: "KEF LSX II LT Analog Stereo", match: true }] } }
]
const cal = { type: E.TUNE_CAL_FILE, answer: { ok: true, name: "7154737_90deg.txt", serial: "7154737", up: true } }
const measured = [{ type: E.TUNE_LOADED, text: done.tune }, { type: E.PROFILES_READ, text: done.profiles }, cal]
const best = eq(done.eq)
const running = (run) => start.concat(measured, best, [{ type: E.TUNE_STARTED, kind: "calibrate" }, { type: E.TUNE_PROGRESS, run }])

const scenes = [
  { name: "first", tab: "calibrate", events: start.concat(eq({})) },
  { name: "result", tab: "calibrate", events: start.concat(measured, best) },
  { name: "controls", tab: "controls", hover: 90, events: start.concat(measured, best, [{ type: E.UI_EQ_SET, values: { trebleAmount: -1.5, wallMode: true, wallModeSetting: -4.5 } }]) },
  { name: "effects", tab: "controls", effects: true, events: start.concat(measured, best) },
  { name: "profiles", tab: "profiles", events: start.concat(measured, best, [{ type: E.PROFILE_ADDED, profile: { id: "p9", name: "Late evening", at: 1, values: { trebleAmount: -1 } } }]) },
  { name: "countdown", tab: "calibrate", events: running({ phase: "countdown", left: 17 }) },
  { name: "running", tab: "calibrate", events: running({ phase: "sweep", step: 9, total: 24, channel: "right", what: { kind: "axis", axis: "wall", level: -5 } }) },
  { name: "problem", tab: "calibrate", events: start.concat(eq({}), [{ type: E.TUNE_STARTED, kind: "calibrate" }, { type: E.TUNE_ENDED, restored: true, failure: { error: "notHeard", text: "" } },
    { type: E.TUNE_CAL_FILE, answer: { ok: false, error: "file", text: "no lines with a frequency and a dB value" } }]) }
]
fs.writeFileSync(path.resolve(process.argv[2]), "var scenes = " + JSON.stringify(scenes) + "\n")
