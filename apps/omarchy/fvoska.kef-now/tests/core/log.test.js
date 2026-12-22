// The log effect and describe(). Today's behavior: Service.qml log(), saveLog,
// startLog, openLog, copyLog and the on…Changed handlers.
const test = require("node:test")
const assert = require("node:assert/strict")
const { of } = require("rxjs")
const { TestScheduler } = require("rxjs/testing")
const { E } = require("../../core/events.js")
const { initialState } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { describe } = require("../../core/describe.js")
const { logEffect } = require("../../core/effects/log.js")
const { fakePorts } = require("../helpers/ports.js")

const speaker = (o) => Object.assign({ connection: "idle", detail: "", source: "unknown", status: "", muted: false,
  nowPlaying: {}, lastError: "" }, o)
const withSpeaker = (o) => Object.assign({}, initialState(), { speaker: speaker(o) })
const none = { type: "x" }

test("describe: connection, input, status, mute", () => {
  const a = withSpeaker({})
  assert.deepEqual(describe(a, withSpeaker({ connection: "reconnecting", detail: "HTTP 500" }), none),
    [{ level: "info", text: "connection: reconnecting (HTTP 500)" }])
  assert.deepEqual(describe(a, withSpeaker({ connection: "connected" }), none),
    [{ level: "info", text: "connection: connected" }])
  assert.deepEqual(describe(a, withSpeaker({ source: "usb" }), none), [{ level: "info", text: "input: usb" }])
  assert.deepEqual(describe(a, withSpeaker({ status: "standby" }), none), [{ level: "info", text: "status: standby" }])
  assert.deepEqual(describe(a, withSpeaker({ muted: true }), none), [{ level: "info", text: "mute: on" }])
  assert.deepEqual(describe(withSpeaker({ muted: true }), a, none), [{ level: "info", text: "mute: off" }])
  assert.deepEqual(describe(a, a, none), [])
})

test("describe: track change only when the string changes", () => {
  const a = withSpeaker({})
  const np = { state: "playing", serviceName: "AirPlay", title: "Title", artist: "Artist" }
  const b = withSpeaker({ nowPlaying: np })
  assert.deepEqual(describe(a, b, none), [{ level: "info", text: "now playing: playing · AirPlay · Title · Artist" }])
  assert.deepEqual(describe(b, withSpeaker({ nowPlaying: Object.assign({}, np, { album: "x" }) }), none), [])
  assert.deepEqual(describe(b, a, none), [{ level: "info", text: "now playing: (nothing)" }])
  const c = withSpeaker({ nowPlaying: { state: "playing", serviceID: "spotify", title: "T" } })
  assert.equal(describe(a, c, none)[0].text, "now playing: playing · spotify · T")
})

test("describe: lastError set is an error line; cleared gives none", () => {
  const a = withSpeaker({})
  assert.deepEqual(describe(a, withSpeaker({ lastError: "No route" }), none),
    [{ level: "error", text: "shown in the card: No route" }])
  assert.deepEqual(describe(withSpeaker({ lastError: "No route" }), a, none), [])
})

test("describe: settings read and missing", () => {
  const a = initialState()
  const b = Object.assign({}, a, { settings: Object.assign({}, a.settings, { volumeStep: 3, limitMin: 10, limitMax: 70, cliamp: false }) })
  const expected = [{ level: "info", text: "settings: step 3, limits 10..70, cliamp off, bar cover on" }]
  assert.deepEqual(describe(a, b, { type: E.SETTINGS_READ }), expected)
  assert.deepEqual(describe(a, b, { type: E.SETTINGS_MISSING }), expected)
  assert.deepEqual(describe(a, b, none), [])
})

test("describe: no speaker slice gives no speaker lines", () => {
  const noSpeaker = () => { const s = initialState(); delete s.speaker; return s }
  assert.deepEqual(describe(noSpeaker(), noSpeaker(), none), [])
  assert.deepEqual(describe(null, noSpeaker(), none), [])
  assert.deepEqual(describe(initialState(), initialState(), none), [])
})

function setup(overrides) {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity // the default (750 ms) ends before the 1000 ms flush
  const ports = fakePorts(Object.assign({ now: () => new Date(2026, 11, 20, 9, 5, 7, 42).getTime() }, overrides))
  const store = createStore(ports, { scheduler: scheduler, effects: [logEffect] })
  const at = (ms, fn) => scheduler.schedule(fn, ms)
  const saves = () => ports.callsTo("saveLog").map((c) => c.args[0])
  const line = (level, text) => store.dispatch({ type: E.LOG_LINE, level: level, text: text })
  return { scheduler, ports, store, at, saves, line }
}

test("line format: local time, level padded to 5, newlines flattened, cut at 600", () => {
  const { scheduler, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.LOG_LINE, level: "info", text: "a\r\nb\nc" })
  store.dispatch({ type: E.LOG_LINE, level: "error", text: "x".repeat(700) })
  scheduler.flush()
  const lines = saves()[0].split("\n")
  assert.equal(lines[0], "2026-12-20 09:05:07.042 info  a b c")
  assert.equal(lines[1], "2026-12-20 09:05:07.042 error " + "x".repeat(600))
  assert.equal(lines[2], "")
  assert.equal(lines.length, 3)
})

test("the buffer keeps the newest 2000 lines", () => {
  const { scheduler, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  for (let i = 0; i < 2005; i++) store.dispatch({ type: E.LOG_LINE, level: "info", text: "n" + i })
  scheduler.flush()
  const lines = saves()[0].split("\n").filter(Boolean)
  assert.equal(lines.length, 2000)
  assert.ok(lines[0].endsWith(" n5"))
  assert.ok(lines[1999].endsWith(" n2004"))
})

test("log/loaded puts the old lines first; earlier lines stay after them", () => {
  const { scheduler, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LINE, level: "info", text: "early" })
  store.dispatch({ type: E.LOG_LOADED, text: "old 1\nold 2\n" })
  store.dispatch({ type: E.LOG_LINE, level: "info", text: "late" })
  scheduler.flush()
  const lines = saves()[0].split("\n").filter(Boolean)
  assert.deepEqual(lines.slice(0, 2), ["old 1", "old 2"])
  assert.ok(lines[2].endsWith("info  early"))
  assert.ok(lines[3].endsWith("info  late"))
  assert.equal(lines.length, 4)
})

test("old lines and new lines together are cut to 2000", () => {
  const { scheduler, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LOADED, text: Array.from({ length: 1999 }, (_, i) => "old" + i).join("\n") })
  store.dispatch({ type: E.LOG_LINE, level: "info", text: "a" })
  store.dispatch({ type: E.LOG_LINE, level: "info", text: "b" })
  scheduler.flush()
  const lines = saves()[0].split("\n").filter(Boolean)
  assert.equal(lines.length, 2000)
  assert.equal(lines[0], "old1")
})

test("flush: 1000 ms after the last line, not before log/loaded", () => {
  const { scheduler, ports, store, at, saves, line } = setup({ saveLog: () => of(true) })
  line("info", "before")
  at(5000, () => assert.equal(saves().length, 0))
  at(6000, () => store.dispatch({ type: E.LOG_LOADED, text: "" }))
  at(6500, () => line("info", "again"))
  at(7499, () => assert.equal(saves().length, 0))
  scheduler.flush()
  assert.equal(saves().length, 1)
  assert.equal(scheduler.now(), 7500)
  assert.equal(saves()[0].split("\n").filter(Boolean).length, 2)
  assert.equal(ports.callsTo("saveLog").length, 1)
})

test("a save result comes back as log/saved", () => {
  const seen = []
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity
  const ports = fakePorts({ saveLog: () => of(false) })
  const store = createStore(ports, { scheduler: scheduler, effects: [logEffect, (event$) => { event$.subscribe((e) => seen.push(e)); return new (require("rxjs").Observable)(() => {}) }] })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  scheduler.flush()
  assert.deepEqual(seen.filter((e) => e.type === E.LOG_SAVED), [{ type: E.LOG_SAVED, ok: false }])
  assert.deepEqual(ports.callsTo("warn").map((c) => c.args[0]), ["kef-now: could not write /state/kef-now/kef-now.log"])
})

test("a log save with no answer fails after 5000 ms, and the next save runs", () => {
  const answers = [() => new (require("rxjs").Subject)(), () => of(true)]
  const { scheduler, ports, store, at, saves, line } = setup({ saveLog: () => answers.shift()() })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  at(2000, () => line("info", "second"))
  scheduler.flush()
  // The first save starts at 1000, fails at 6000; the second waits for it.
  assert.equal(saves().length, 2)
  assert.equal(scheduler.now(), 6000)
  assert.deepEqual(ports.callsTo("warn").map((c) => c.args[0]), ["kef-now: could not write /state/kef-now/kef-now.log"])
  assert.ok(saves()[1].includes("info  second"))
})

test("warn and error lines go to ports.warn; info does not", () => {
  const { store, ports, line } = setup()
  line("info", "fine")
  line("warn", "careful")
  line("error", "bad\nthing")
  assert.deepEqual(ports.callsTo("warn").map((c) => c.args[0]), ["kef-now: careful", "kef-now: bad thing"])
  void store
})

test("ui/openLog saves now, then launches the editor", () => {
  const { scheduler, ports, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.UI_OPEN_LOG })
  assert.equal(saves().length, 1)
  assert.match(saves()[0], /info {2}log opened in the editor\n$/)
  assert.deepEqual(ports.callsTo("launch").map((c) => c.args[0]), [["omarchy", "launch", "editor", "/state/kef-now/kef-now.log"]])
  scheduler.flush()
  assert.equal(saves().length, 1, "the wait for the flush was dropped")
})

test("ui/copyLog saves, then runs wl-copy on the path; exit 0 logs nothing", () => {
  const { scheduler, ports, store, saves } = setup({ saveLog: () => of(true), run: () => of({ code: 0, stdout: "" }) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.UI_COPY_LOG })
  assert.equal(saves().length, 1)
  assert.deepEqual(ports.callsTo("run").map((c) => c.args[0]), [["sh", "-c", "wl-copy < \"$1\"", "kef-now", "/state/kef-now/kef-now.log"]])
  scheduler.flush()
  assert.equal(saves().length, 1)
})

test("ui/copyLog: a non-zero exit logs wl-copy failed as warn", () => {
  const { scheduler, ports, store, saves } = setup({ saveLog: () => of(true), run: () => of({ code: 3, stdout: "" }) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.UI_COPY_LOG })
  scheduler.flush()
  assert.deepEqual(ports.callsTo("warn").map((c) => c.args[0]), ["kef-now: wl-copy failed (exit 3)"])
  assert.match(saves()[saves().length - 1], /warn {2}wl-copy failed \(exit 3\)\n$/)
})

test("events through the store give today's lines (describe is wired in)", () => {
  const { scheduler, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.SETTINGS_READ, text: '{"volumeStep":4}' })
  store.dispatch({ type: E.SETTINGS_READ, text: '{"volumeStep":4}' })
  scheduler.flush()
  const lines = saves()[0].split("\n").filter(Boolean)
  assert.equal(lines.length, 2)
  assert.ok(lines[0].endsWith("info  settings: step 4, limits -1..-1, cliamp on, bar cover on"))
})

test("the first event logs no speaker lines from the initial state (no state change yet)", () => {
  assert.ok(initialState().speaker, "the real speaker slice is in the state")
  const { scheduler, store, saves } = setup({ saveLog: () => of(true) })
  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.LOG_LINE, level: "info", text: "marker" })
  scheduler.flush()
  const text = saves()[0]
  assert.match(text, /marker/)
  assert.doesNotMatch(text, /connection:|input:|status:|mute:|now playing:/)
})
