// Whole calibrations without sound: a simulated speaker in a simulated room,
// the real core, and a clock that takes no time.
const Rx = require("rxjs")
const { E } = require("../../core/events.js")
const { createStore, defaultEffects } = require("../../core/store.js")
const { logEffect } = require("../../core/effects/log.js")
const { fakePorts } = require("./ports.js")
const { fakeSpeaker } = require("./fake-speaker.js")
const { clock } = require("./virtual-time.js")
const { room } = require("./room.js")

const MINUTE = 60000
const line = (o) => ({ code: 0, stdout: JSON.stringify(o) + "\n" })
const UMIK = { name: "umik", label: "Umik-1", match: true, volumeDb: 0, muted: false }
const KEF = { name: "kef", label: "KEF LSX II LT", match: true, volumeDb: 0, muted: false, playing: [] }

// options: quiet (dB the sweeps are quieter than usual; a step of the volume is 1 dB), speaker (fakeSpeaker's), room (room.js's), settings, devices,
// saved (calibration.json), profiles (eq-profiles.json), assumptions,
// window: false to leave the EQ window closed, sweep(call) → an answer to give in place of the room's, or undefined.
function setup(options) {
  const o = options || {}
  const { scheduler, wait } = clock()
  const speaker = fakeSpeaker(scheduler, o.speaker)
  const hear = room(o.room)
  const sweeps = []
  let awake = 0
  const run = (argv, opts) => {
    if (/kef-now-send$/.test(argv[2])) return speaker.send(opts)
    if (argv[0] === "systemd-inhibit") return new Rx.Observable(() => { awake++; return () => { awake-- } })
    if (argv[3] === "devices") return Rx.timer(50, scheduler).pipe(Rx.map(() => line(Object.assign({ ok: true, numpy: true, sources: [UMIK], sinks: [KEF] }, o.devices))))
    return Rx.timer(20, scheduler).pipe(Rx.map(() => o.file ? line(o.file(argv, opts)) : { code: 1, stdout: "" }))
  }
  const heard = (call, db) => {
    const loud = call.level + call.volume - 30 - (o.quiet || 0)
    return 65 + loud < 3 ? { ok: false, error: "notHeard", text: "" }
      : { ok: true, db, snrDb: 65 + loud, peakDb: loud - 20, delayMs: 120, outputDb: 0, micDb: 0 }
  }
  // A sweep: the curve in parts while it plays, then the answer.
  const lines = (argv) => {
    const arg = (name) => { const i = argv.findIndex((x) => x === name || x.startsWith(name + "=")); return i < 0 ? "" : argv[i].includes("=") ? argv[i].split("=")[1] : argv[i + 1] }
    const bass = argv.includes("--range")
    const ms = bass ? 3000 : 5000
    // The room is heard as the EQ is in the middle of the sweep.
    return Rx.timer(700 + ms / 2, scheduler).pipe(Rx.mergeMap(() => {
      const call = { channel: arg("--channel"), level: Number(arg("--level")), label: arg("--label"), cal: arg("--cal"), bass,
        volume: speaker.volume, eq: Object.assign({}, speaker.eq), at: scheduler.now(), n: sweeps.length }
      sweeps.push(call)
      const db = hear(call.eq, call.channel).map((v) => Math.round(v * 100) / 100)
      const parts = Rx.interval(ms / 24, scheduler).pipe(Rx.take(12),
        Rx.map((i) => ({ line: JSON.stringify({ live: db.slice(i * 20, i * 20 + 20), from: i * 20 }) })))
      const end = Rx.timer(1500, scheduler).pipe(Rx.mergeMap(() => {
        const own = o.sweep && o.sweep(call, api)
        return Rx.of({ line: JSON.stringify(own || heard(call, db)) }, { code: 0 })
      }))
      return Rx.concat(parts, end)
    }))
  }
  const answer = () => Rx.timer(5, scheduler).pipe(Rx.map(() => true))
  const saved = { tune: null, profiles: null }
  const ports = fakePorts({
    now: () => scheduler.now(), http: speaker.http, run: run, lines: lines,
    saveTune: (text) => { saved.tune = text; return answer() }, saveProfiles: (text) => { saved.profiles = text; return answer() },
    saveSettings: answer, saveLog: answer
  })
  const listeners = []
  const recorder = (event$) => event$.pipe(Rx.tap((e) => listeners.forEach((f) => f(e))), Rx.ignoreElements())
  const store = createStore(ports, { scheduler: scheduler, effects: [recorder].concat(defaultEffects.filter((f) => f !== logEffect)) })
  const seen = []
  store.state$.subscribe(() => {})
  const send = (type, payload) => store.dispatch(Object.assign({ type: type }, payload))
  const state = () => store.getState()
  const api = { onEvent: (f) => listeners.push(f), speaker, store, ports, send, wait, state, sweeps, saved, seen, awake: () => awake, tune: () => state().tune, scheduler, hear }
  if (o.assumptions) send(E.ASSUMPTIONS_READ, { text: JSON.stringify(o.assumptions) })
  send(E.SETTINGS_READ, { text: JSON.stringify(Object.assign({ host: "kef.local" }, o.settings)) })
  send(E.TUNE_LOADED, { text: o.saved || "" })
  send(E.PROFILES_READ, { text: o.profiles || "" })
  wait(500)
  if (o.window !== false) {
    send(E.UI_EQ_OPEN)
    wait(500)
  }
  return api
}

// A calibration from start to end → { eq (on the speaker), tune (calibration.json), profiles (eq-profiles.json) }.
function runCalibration(options) {
  const t = setup(options)
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(15 * MINUTE)
  return { eq: t.speaker.eq, tune: t.saved.tune, profiles: t.saved.profiles }
}

module.exports = { setup, runCalibration, MINUTE }
