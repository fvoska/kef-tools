// The scenes render.qml draws, as JSON: events for the real core. The
// measurement is a whole calibration of the simulated speaker and room.
const fs = require("node:fs")
const path = require("node:path")
const { E } = require("../../core/events.js")
const { runCalibration } = require("../helpers/calibration.js")
const { plainEq } = require("../helpers/fake-speaker.js")

const done = runCalibration({ speaker: { eq: { deskMode: true, deskModeSetting: -8, trebleAmount: 2, subwooferCount: 1, highPassModeFreq: 65, subOutLPFreq: 55 } },
  room: { seed: 4, sub: { knob: 0, ms: 4 } } })
const session = JSON.parse(done.tune).session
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
// A run in the middle: what was swept so far, and a sweep that plays.
const heard = session.results.filter((r) => r.kind !== "suggestion").slice(0, 5)
const parts = [{ what: { kind: "sub", high: 65, low: 55 } }, { what: { kind: "sub", high: 70, low: 60 } }, { what: { kind: "sub", high: 60, low: 50 } }]
  .concat(session.results.filter((r) => r.kind !== "suggestion").map((r) => ({ what: { kind: r.kind, axis: r.axis, level: r.level } })), [{ what: { kind: "suggestion" } }])
  .map((p, i) => ({ what: p.what, done: i < 8, rms: i > 2 && i < 8 ? heard[i - 3].rms : null }))
const running = (run, points) => start.concat(measured, best, [{ type: E.TUNE_STARTED, kind: "calibrate" }, { type: E.TUNE_PROGRESS, run: Object.assign({ parts }, run) }],
  heard.map((r) => ({ type: E.TUNE_HEARD, what: { kind: r.kind, axis: r.axis, level: r.level }, db: r.db, rms: r.rms })),
  points ? [{ type: E.TUNE_LIVE, channel: "right", from: 0, db: session.results[6].db.slice(0, points).map((v, i) => v + Math.sin(i * 1.7) * 0.6) }] : [])

const inputs = ["wifi", "bluetooth", "tv", "usb"].map((input) => {
  const raw = Object.assign(plainEq(), done.eq, input === "tv" ? { profileId: "c", profileName: "Cinema", trebleAmount: 1 } : {})
  return { input, raw, values: { trebleAmount: raw.trebleAmount, deskMode: raw.deskMode } }
})
const onUsb = { type: E.SPEAKER_READ, generation: 1, path: "settings:/kef/play/physicalSource", value: { type: "kefPhysicalSource", kefPhysicalSource: "usb" }, at: 0 }
const fans = [
  { type: E.UI_SETTINGS_CHANGED, patch: { fans: { quiet: true, chosen: { "nct6797:2": { name: "Water cooler", mode: "min", percent: 30 }, "nct6797:3": { name: "Case front", mode: "off", percent: 30 } } } } },
  { type: E.FANS_LISTED, answer: { ok: true, helper: "ok", fans: [{ id: "nct6797:2", connector: 2, rpm: 1264 }, { id: "nct6797:3", connector: 3, rpm: 892 }, { id: "nct6797:4", connector: 4, rpm: 881 }] } }
]
const scenes = [
  { name: "fans", tab: "calibrate", settings: { fans: true }, events: start.concat(fans, [{ type: E.UI_SETTINGS_OPEN }]) },
  { name: "fans-missing", tab: "calibrate", settings: { fans: true }, events: start.concat([{ type: E.FANS_LISTED, answer: { ok: true, helper: "missing", fans: [] } }, { type: E.UI_SETTINGS_OPEN }]) },
  { name: "fans-result", tab: "calibrate", events: start.concat(measured, best, fans, [{ type: E.FANS_HELD, ids: ["nct6797:2", "nct6797:3"] }, { type: E.FANS_RELEASED, early: "" },
    { type: E.FANS_RESTORED, ok: false, slow: ["nct6797:3"], full: [] }]) },
  { name: "profiles", tab: "profiles", events: start.concat(onUsb, measured, best, [{ type: E.EQ_INPUTS, list: inputs }, { type: E.PROFILE_SEEN, at: 1, raw: Object.assign({}, inputs[0].raw, { profileId: "n1", profileName: "Night", trebleAmount: -1 }) }, { type: E.PROFILE_ADDED, profile: { id: "p8", name: "Late evening, with a name that is longer than the card is wide", at: 1, values: { trebleAmount: 1 } } }]) },
  { name: "inputs", tab: "controls", events: start.concat(onUsb, measured, best, [{ type: E.EQ_INPUTS, list: inputs }]) },
  { name: "first", tab: "calibrate", events: start.concat(eq({})) },
  { name: "typical", tab: "controls", mode: "effects", events: start.concat(eq({ subwooferCount: 1 })) },
  { name: "result", tab: "calibrate", events: start.concat(measured, best) },
  { name: "controls", tab: "controls", hover: 90, events: start.concat(measured, best, [{ type: E.UI_EQ_SET, values: { trebleAmount: -1.5, wallMode: true, wallModeSetting: -4.5 } }]) },
  { name: "effects", tab: "profiles", mode: "effects", events: start.concat(measured, best, [{ type: E.PROFILE_ADDED, profile: { id: "p9", name: "Late evening", at: 1, values: { trebleAmount: -1 } } }]) },
  { name: "sweeps", tab: "calibrate", mode: "sweeps", events: start.concat(measured, best) },
  { name: "countdown", tab: "calibrate", events: running({ phase: "countdown", left: 17, step: 3, total: 40, part: 0 }) },
  { name: "running", tab: "calibrate", live: true, events: running({ phase: "sweep", step: 25, total: 40, channel: "right", part: 8 }, 150) },
  { name: "filter", tab: "controls", events: start.concat(measured, best, [{ type: E.TUNE_DEVICES, answer: { ok: true, numpy: true, effects: ["EasyEffects"],
    sources: [], sinks: [{ name: "kef", label: "KEF", match: true, filters: ["EasyEffects"], playing: [] }] } }]) },
  { name: "volume", tab: "calibrate", events: start.concat(eq({}), [{ type: E.UI_SETTINGS_CHANGED, patch: { calibration: { volume: 42 } } }]) },
  { name: "problem", tab: "calibrate", events: start.concat(eq({}), [{ type: E.TUNE_STARTED, kind: "calibrate" }, { type: E.TUNE_ENDED, restored: true, failure: { error: "notHeard", text: "" } },
    { type: E.TUNE_CAL_FILE, answer: { ok: false, error: "file", text: "no lines with a frequency and a dB value" } }]) }
]
fs.writeFileSync(path.resolve(process.argv[2]), "var scenes = " + JSON.stringify(scenes) + "\n")
