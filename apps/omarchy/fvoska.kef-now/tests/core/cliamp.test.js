// The cliamp slice, origin / fromCliamp, the station effect and the log
// lines. Today's behavior: Service.qml cliamp section (origin, fromCliamp,
// refreshCliampStation) and its onOriginChanged / onCliampStateChanged logs.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { describe } = require("../../core/describe.js")
const { origin, fromCliamp } = require("../../core/selectors.js")
const { cliampEffect } = require("../../core/effects/cliamp.js")
const Model = require("../../Model.js")
const { fakePorts } = require("../helpers/ports.js")

const fixtures = path.resolve(__dirname, "../../../../macos/Tests/KefKitTests/Fixtures")
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"))
const usb = Model.parseNowPlaying(fixture("player-data-usb.json"))
const airplay = Model.parseNowPlaying(fixture("player-data-airplay.json"))

const snap = (o) => Object.assign({ present: true, bus: "org.mpris.MediaPlayer2.cliamp", state: "playing",
  title: "Thank You for Sending Me an Angel", artist: "Talking Heads", album: "", artUrl: "", lengthMs: 0,
  canPrevious: true, canNext: true, canToggle: true, canSeek: false, positionSupported: false }, o)
const changed = (o) => ({ type: E.CLIAMP_CHANGED, snapshot: snap(o) })
const withSpeaker = (state, source, np) =>
  Object.assign({}, state, { speaker: Object.assign({}, state.speaker, { source, nowPlaying: np }) })
const stateWith = (source, np, cliampOn, o) => {
  let s = withSpeaker(initialState(), source, np)
  s = reduce(s, { type: E.SETTINGS_READ, text: JSON.stringify({ cliamp: cliampOn }) })
  return reduce(s, changed(o))
}

test("initial cliamp slice", () => {
  assert.deepEqual(initialState().cliamp, {
    present: false, bus: "", state: "", title: "", artist: "", album: "", artUrl: "", lengthMs: 0,
    canPrevious: false, canNext: false, canToggle: false, canSeek: false, positionSupported: false, station: ""
  })
})

test("cliamp/changed stores the snapshot fields as given, long text sliced", () => {
  const s = reduce(initialState(), changed({ title: "x".repeat(400), lengthMs: 5000, canSeek: true, positionSupported: true })).cliamp
  assert.equal(s.present, true)
  assert.equal(s.title.length, 300)
  assert.equal(s.lengthMs, 5000)
  assert.equal(s.canSeek, true)
  assert.equal(s.bus, "org.mpris.MediaPlayer2.cliamp")
})

test("cliamp/changed with present:false resets the slice, station too", () => {
  let s = reduce(initialState(), changed({}))
  s = reduce(s, { type: E.CLIAMP_STATION, name: "Radio X" })
  assert.equal(s.cliamp.station, "Radio X")
  s = reduce(s, { type: E.CLIAMP_CHANGED, snapshot: { present: false } })
  assert.deepEqual(s.cliamp, initialState().cliamp)
})

test("an equal snapshot gives the same state object", () => {
  const s = reduce(initialState(), changed({}))
  assert.equal(reduce(s, changed({})), s)
  const init = initialState()
  assert.equal(reduce(init, { type: E.CLIAMP_CHANGED, snapshot: { present: false } }), init)
})

test("the station stays while the snapshot changes", () => {
  let s = reduce(initialState(), changed({}))
  s = reduce(s, { type: E.CLIAMP_STATION, name: "Radio X" })
  s = reduce(s, changed({ title: "Next" }))
  assert.equal(s.cliamp.station, "Radio X")
})

test("origin: cliamp on a wired input, kef on AirPlay, kef when cliamp is off", () => {
  assert.equal(origin(stateWith("usb", usb, true)), "cliamp")
  assert.equal(fromCliamp(stateWith("usb", usb, true)), true)
  assert.equal(origin(stateWith("wifi", airplay, true)), "kef")
  assert.equal(fromCliamp(stateWith("wifi", airplay, true)), false)
  assert.equal(origin(stateWith("usb", usb, false)), "kef")
  assert.equal(fromCliamp(stateWith("usb", usb, false)), false)
  assert.equal(origin(stateWith("usb", usb, true, { state: "stopped" })), "kef")
  assert.equal(origin(stateWith("usb", usb, true, { present: false })), "kef")
})

test("origin: standby gives kef", () => {
  const s = stateWith("usb", usb, true)
  const standby = Object.assign({}, s, { speaker: Object.assign({}, s.speaker, { status: "standby" }) })
  assert.equal(origin(standby), "kef")
})

test("describe: showing and cliamp state lines", () => {
  const a = stateWith("usb", usb, true, { present: false })
  const b = reduce(a, changed({}))
  assert.deepEqual(describe(a, b, changed({})), [
    { level: "info", text: "showing: cliamp" },
    { level: "info", text: "cliamp: playing" }
  ])
  const c = reduce(b, changed({ state: "paused" }))
  assert.deepEqual(describe(b, c, changed({ state: "paused" })), [{ level: "info", text: "cliamp: paused" }])
  const d = reduce(c, { type: E.CLIAMP_CHANGED, snapshot: { present: false } })
  assert.deepEqual(describe(c, d, {}), [
    { level: "info", text: "showing: the speaker" },
    { level: "info", text: "cliamp: gone" }
  ])
  assert.deepEqual(describe(b, b, {}), [])
})

test("describe: cliamp playing on AirPlay logs its state but not showing", () => {
  const a = stateWith("wifi", airplay, true, { present: false })
  const b = reduce(a, changed({}))
  assert.deepEqual(describe(a, b, {}), [{ level: "info", text: "cliamp: playing" }])
})

// The station effect on its own: a state$ the test sets, the fake run port.
function station() {
  const { BehaviorSubject, Subject } = require("rxjs")
  const ports = fakePorts()
  const state$ = new BehaviorSubject(stateWith("usb", usb, true, { present: false }))
  const out = []
  const sub = cliampEffect(new Subject(), state$, ports).subscribe((e) => out.push(e))
  const set = (s) => state$.next(s)
  const runs = () => ports.callsTo("run")
  return { ports, set, out, runs, sub }
}
const answer = (ports, stdout) => ports.answer("run", () => true, { code: 0, stdout })
const radio = JSON.stringify({ track: { station: "Radio X" } })

test("station effect: fromCliamp turns true -> one run, its station is emitted", () => {
  const t = station()
  assert.equal(t.runs().length, 0)
  t.set(stateWith("usb", usb, true, {}))
  assert.equal(t.runs().length, 1)
  assert.deepEqual(t.runs()[0].args, [["cliamp", "status", "--json"], {}])
  answer(t.ports, radio)
  assert.deepEqual(t.out, [{ type: E.CLIAMP_STATION, name: "Radio X" }])
  t.sub.unsubscribe()
})

test("station effect: a new title while fromCliamp runs again", () => {
  const t = station()
  t.set(stateWith("usb", usb, true, {}))
  answer(t.ports, radio)
  t.set(stateWith("usb", usb, true, { title: "Next" }))
  assert.equal(t.runs().length, 2)
  answer(t.ports, JSON.stringify({ track: {} }))
  assert.deepEqual(t.out.map((e) => e.name), ["Radio X", ""])
  t.sub.unsubscribe()
})

test("station effect: a second trigger while a run is open starts no other", () => {
  const t = station()
  t.set(stateWith("usb", usb, true, {}))
  t.set(stateWith("usb", usb, true, { title: "Next" }))
  assert.equal(t.runs().length, 1)
  t.sub.unsubscribe()
})

test("station effect: fromCliamp false clears the station without a run", () => {
  const t = station()
  const on = reduce(stateWith("usb", usb, true, {}), { type: E.CLIAMP_STATION, name: "Radio X" })
  t.set(on)
  answer(t.ports, radio)
  t.set(reduce(on, { type: E.CLIAMP_CHANGED, snapshot: { present: false } }))
  // the reset already cleared the slice's station: nothing to clear
  assert.equal(t.runs().length, 1)
  const stale = reduce(on, changed({ state: "stopped" }))
  t.set(stale)
  assert.equal(t.runs().length, 1)
  assert.deepEqual(t.out[t.out.length - 1], { type: E.CLIAMP_STATION, name: "" })
  t.sub.unsubscribe()
})

test("station effect: an answer after cliamp went away is dropped", () => {
  const t = station()
  t.set(stateWith("usb", usb, true, {}))
  t.set(stateWith("usb", usb, true, { present: false }))
  assert.equal(t.ports.open("run").length, 1)
  t.ports.subjects.run[0].next({ code: 0, stdout: radio })
  assert.deepEqual(t.out, [])
  t.sub.unsubscribe()
})

test("station effect: a run that errors gives no station and a later trigger runs again", () => {
  const t = station()
  t.set(stateWith("usb", usb, true, {}))
  t.ports.subjects.run[0].error(new Error("spawn failed"))
  assert.deepEqual(t.out, [{ type: E.CLIAMP_STATION, name: "" }])
  t.set(stateWith("usb", usb, true, { title: "Next" }))
  assert.equal(t.runs().length, 2)
  t.ports.subjects.run[1].next({ code: 0, stdout: radio })
  assert.equal(t.out[t.out.length - 1].name, "Radio X")
  t.sub.unsubscribe()
})

test("station effect: stdout is cut to 64 KiB before it is parsed", () => {
  const t = station()
  t.set(stateWith("usb", usb, true, {}))
  const pad = " ".repeat(64 * 1024)
  answer(t.ports, pad + radio)
  assert.deepEqual(t.out, [{ type: E.CLIAMP_STATION, name: "" }])
  t.sub.unsubscribe()
})

test("in the store: cliamp/changed on a wired input sets the station", () => {
  const ports = fakePorts()
  const store = createStore(ports, { effects: [cliampEffect] })
  store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify({ cliamp: true }) })
  store.dispatch(changed({}))
  // the speaker is idle (source unknown): cliamp does not cover it
  assert.equal(ports.callsTo("run").length, 0)
  assert.equal(store.getState().cliamp.station, "")
  store.dispose()
})
