// The Roon slice, effect, selectors and log lines. Today's behavior:
// Service.qml Roon section (roonApply, roonRestart, roonProc.onExited,
// roonEvent, roonSend with its 4000 ms timeout, the setters' log lines).
const test = require("node:test")
const assert = require("node:assert/strict")
const Rx = require("rxjs")
const { TestScheduler } = require("rxjs/testing")
const Model = require("../../Model.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { describe } = require("../../core/describe.js")
const sel = require("../../core/selectors.js")
const { roonEffect, roonSend } = require("../../core/effects/roon.js")
const { fakePorts } = require("../helpers/ports.js")

const HELPER = ["python3", "-I", "/plugin/bin/kef-now-roon"]
const zone = (id, name, extra) => Object.assign({ id: id, name: name, state: "playing", title: "Song", position: 42 }, extra)
const line = (event, at) => ({ type: E.ROON_LINE, event: event, at: at === undefined ? 1000 : at })

function setup(settings, opts) {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity // the restart waits 3000 ms
  const ports = fakePorts(Object.assign({ now: () => scheduler.now() }, opts))
  const seen = []
  const record = (event$) => event$.pipe(Rx.tap((e) => seen.push(e)), Rx.ignoreElements())
  // The store's own event stream, for roonSend.
  const events = {}
  const capture = (event$) => { events.event$ = event$; return Rx.EMPTY }
  const store = createStore(ports, { scheduler: scheduler, effects: [record, capture, roonEffect] })
  if (settings) store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify(settings) })
  const calls = () => ports.calls.filter((c) => c.name.indexOf("roon.") === 0).map((c) => [c.name].concat(c.args))
  const roon = () => store.getState().roon
  const at = (ms, fn) => scheduler.schedule(fn, ms)
  const set = (patch) => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: patch })
  return { scheduler, ports, store, seen, calls, roon, at, set, event$: events.event$ }
}

// A connected helper with zones; the speaker is called "LSX II".
function connected(zones) {
  const t = setup({ roon: { enabled: true } })
  t.store.dispatch({ type: E.SPEAKER_CONNECTING, generation: 1 })
  t.store.dispatch({ type: E.SPEAKER_POLLED, generation: 1, at: 0,
    items: [{ path: Model.paths.deviceName, value: { type: "string_", string_: "LSX II" } }] })
  t.store.dispatch(line({ event: "registered", core: { name: "Core" } }))
  t.store.dispatch(line({ event: "zones", zones: zones || [zone("z1", "LSX II"), zone("z2", "Kitchen", { position: 7 })] }, 2000))
  return t
}

// ------------------------------------------------------------ the helper process

test("initial roon slice", () => {
  assert.deepEqual(initialState().roon, { status: "off", detail: "", core: "", zones: [], position: { sec: 0, at: 0 } })
})

test("not started before the settings are read, nor while Roon is off", () => {
  const t = setup()
  assert.deepEqual(t.calls(), [])
  t.store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify({ roon: { enabled: false } }) })
  assert.deepEqual(t.calls(), [])
  assert.equal(t.roon().status, "off")
  assert.ok(!t.seen.some((e) => e.type === E.ROON_STOPPED))
})

test("started once the settings are read with Roon on; with --address when one is set", () => {
  const t = setup({ roon: { enabled: true } })
  assert.deepEqual(t.calls(), [["roon.start", HELPER]])
  assert.equal(t.roon().status, "starting")
  const u = setup({ roon: { enabled: true, address: "core.local:9331" } })
  assert.deepEqual(u.calls(), [["roon.start", HELPER.concat(["--address", "core.local:9331"])]])
})

test("switched off: stopped, status off, no zones and no Core", () => {
  const t = connected()
  t.set({ roon: { enabled: false } })
  assert.deepEqual(t.calls().slice(1), [["roon.stop"]])
  assert.deepEqual(t.roon(), initialState().roon)
  // Its exit then changes nothing and starts nothing.
  t.store.dispatch({ type: E.ROON_EXITED, code: 0 })
  t.scheduler.flush()
  assert.equal(t.roon().status, "off")
  assert.deepEqual(t.calls().slice(1), [["roon.stop"]])
})

test("an exit while wanted: failed, helper exited (N), started again 3000 ms later", () => {
  const t = connected()
  t.store.dispatch({ type: E.ROON_EXITED, code: 1 })
  assert.equal(t.roon().status, "failed")
  assert.equal(t.roon().detail, "helper exited (1)")
  assert.deepEqual(t.roon().zones, [])
  t.at(2999, () => assert.equal(t.calls().length, 1))
  t.at(3001, () => {
    assert.deepEqual(t.calls(), [["roon.start", HELPER], ["roon.start", HELPER]])
    assert.equal(t.roon().status, "starting")
  })
  t.scheduler.flush()
})

test("switched off while a restart waits: it does not start", () => {
  const t = connected()
  t.store.dispatch({ type: E.ROON_EXITED, code: 1 })
  t.at(1000, () => t.set({ roon: { enabled: false } }))
  t.scheduler.flush()
  assert.deepEqual(t.calls(), [["roon.start", HELPER]])
  assert.equal(t.roon().status, "off")
})

test("an address change while it runs: stopped, then started again 3000 ms later with the new address", () => {
  const t = connected()
  t.set({ roon: { address: "192.168.1.41" } })
  assert.deepEqual(t.calls().slice(1), [["roon.stop"]])
  // Its exit comes in: failed, and the wait starts again from there.
  t.at(500, () => t.store.dispatch({ type: E.ROON_EXITED, code: -15 }))
  t.at(3499, () => assert.equal(t.calls().length, 2))
  t.at(3501, () => assert.deepEqual(t.calls()[2], ["roon.start", HELPER.concat(["--address", "192.168.1.41"])]))
  t.scheduler.flush()
  assert.equal(t.calls().length, 3)
})

test("an address change while Roon is off starts nothing", () => {
  const t = setup({ roon: { enabled: false } })
  t.set({ roon: { address: "192.168.1.41" } })
  t.scheduler.flush()
  assert.deepEqual(t.calls(), [])
})

// ------------------------------------------------------------ the helper's lines

test("lines: searching, connecting, awaitingApproval, registered, disconnected", () => {
  const t = setup({ roon: { enabled: true } })
  t.store.dispatch(line({ event: "searching" }))
  assert.equal(t.roon().status, "searching")
  t.store.dispatch(line({ event: "connecting", host: "h".repeat(200) }))
  assert.equal(t.roon().status, "connecting")
  assert.equal(t.roon().detail.length, 120)
  t.store.dispatch(line({ event: "awaitingApproval", core: "Core" }))
  assert.equal(t.roon().status, "awaiting")
  assert.equal(t.roon().core, "Core")
  t.store.dispatch(line({ event: "registered", core: { name: "Main Core" } }))
  assert.equal(t.roon().status, "connected")
  assert.equal(t.roon().core, "Main Core")
  t.store.dispatch(line({ event: "zones", zones: [zone("z1", "A")] }))
  t.store.dispatch(line({ event: "disconnected", reason: "r".repeat(400) }))
  assert.equal(t.roon().status, "disconnected")
  assert.equal(t.roon().detail.length, 300)
  assert.deepEqual(t.roon().zones, [])
})

test("lines: unknown or broken lines change nothing", () => {
  const s = initialState()
  assert.equal(reduce(s, line(null)), s)
  assert.equal(reduce(s, line({ event: 3 })), s)
  assert.equal(reduce(s, line({ event: "other" })), s)
  assert.equal(reduce(s, line({ event: "log", message: "x" })), s)
  assert.equal(reduce(s, line({ event: "result", id: 1, ok: true })), s)
})

test("zones: at most 100; the speaker's zone (named like it) gives the position", () => {
  const t = connected()
  assert.equal(t.roon().zones.length, 2)
  assert.equal(sel.roonReady(t.store.getState()), true)
  assert.equal(sel.roonZone(t.store.getState()).id, "z1")
  assert.deepEqual(t.roon().position, { sec: 42, at: 2000 })
  const many = Array.from({ length: 150 }, (_, i) => zone("z" + i, "Z" + i))
  t.store.dispatch(line({ event: "zones", zones: many }))
  assert.equal(t.roon().zones.length, 100)
  assert.equal(sel.roonZone(t.store.getState()), null)
  assert.deepEqual(t.roon().position, { sec: 0, at: 0 })
})

test("roonZone: the chosen zone wins; none while not connected", () => {
  const t = connected()
  t.set({ roon: { zone: "z2" } })
  assert.equal(sel.roonZone(t.store.getState()).id, "z2")
  // Another zone: its position is taken (roon/zonePicked).
  assert.deepEqual(t.roon().position, { sec: 7, at: 0 })
  t.store.dispatch(line({ event: "disconnected", reason: "x" }))
  assert.equal(sel.roonReady(t.store.getState()), false)
  assert.equal(sel.roonZone(t.store.getState()), null)
})

test("seek: only for the speaker's zone, and only with a number", () => {
  const t = connected()
  const zonesBefore = t.roon().zones
  t.store.dispatch(line({ event: "seek", zone: "z1", seconds: 50 }, 3000))
  assert.deepEqual(t.roon().position, { sec: 50, at: 3000 })
  assert.equal(t.roon().zones, zonesBefore, "the zone list is not rebuilt")
  t.store.dispatch(line({ event: "seek", zone: "z2", seconds: 9 }, 4000))
  t.store.dispatch(line({ event: "seek", zone: "z1", seconds: "9" }, 4000))
  assert.deepEqual(t.roon().position, { sec: 50, at: 3000 })
})

// ------------------------------------------------------------ roonSend

test("roonSend: not running gives helper not running, and writes nothing", () => {
  const t = setup({ roon: { enabled: false } })
  const out = []
  roonSend(t.ports, t.store.getState(), Rx.NEVER, t.scheduler, { cmd: "control" }).subscribe((r) => out.push(r))
  assert.deepEqual(out, [{ ok: false, status: "helper not running" }])
  assert.deepEqual(t.calls(), [])
})

test("roonSend: one JSON line with an id; the matching roon/result answers", () => {
  const t = connected()
  const out = []
  // The effect turns the result line into roon/result, which roonSend waits for.
  roonSend(t.ports, t.store.getState(), t.event$, t.scheduler, { cmd: "control", zone: "z1", control: "next" })
    .subscribe((r) => out.push(r))
  const writes = t.calls().filter((c) => c[0] === "roon.write")
  assert.equal(writes.length, 1)
  assert.ok(writes[0][1].endsWith("\n"))
  const sent = JSON.parse(writes[0][1])
  assert.equal(sent.cmd, "control")
  assert.equal(sent.control, "next")
  assert.equal(typeof sent.id, "number")
  t.store.dispatch(line({ event: "result", id: sent.id + 1000, ok: false, status: "other" }))
  assert.deepEqual(out, [])
  t.store.dispatch(line({ event: "result", id: sent.id, ok: true, status: "Success" }))
  assert.deepEqual(out, [{ ok: true, status: "Success" }])
  t.scheduler.flush()
  assert.equal(out.length, 1, "the timeout does not answer again")
})

test("roonSend: no answer after 4000 ms", () => {
  const t = connected()
  const out = []
  roonSend(t.ports, t.store.getState(), Rx.NEVER, t.scheduler, { cmd: "seek", zone: "z1", seconds: 10 }).subscribe((r) => out.push(r))
  t.at(3999, () => assert.deepEqual(out, []))
  t.at(4001, () => assert.deepEqual(out, [{ ok: false, status: "no answer" }]))
  t.scheduler.flush()
})

test("roonSend: ids are new for each command", () => {
  const t = connected()
  roonSend(t.ports, t.store.getState(), Rx.NEVER, t.scheduler, { cmd: "a" }).subscribe()
  roonSend(t.ports, t.store.getState(), Rx.NEVER, t.scheduler, { cmd: "b" }).subscribe()
  const ids = t.calls().filter((c) => c[0] === "roon.write").map((c) => JSON.parse(c[1]).id)
  assert.notEqual(ids[0], ids[1])
})

test("result lines become roon/result events", () => {
  const t = connected()
  t.store.dispatch(line({ event: "result", id: 7, ok: true, status: "Success" }))
  assert.deepEqual(t.seen.filter((e) => e.type === E.ROON_RESULT), [{ type: E.ROON_RESULT, id: 7, ok: true, status: "Success" }])
})

// ------------------------------------------------------------ log lines

test("describe: the helper's lines and its exit", () => {
  let s = reduce(initialState(), { type: E.SETTINGS_READ, text: JSON.stringify({ roon: { enabled: true } }) })
  const step = (e) => { const n = reduce(s, e); const out = describe(s, n, e); s = n; return out }
  assert.deepEqual(step(line({ event: "searching" })), [])
  assert.deepEqual(step(line({ event: "awaitingApproval", core: "Core" })),
    [{ level: "info", text: "Roon: waiting for approval in Roon on Core" }])
  assert.deepEqual(step(line({ event: "registered", core: { name: "Core" } })), [{ level: "info", text: "Roon: connected to Core" }])
  assert.deepEqual(step(line({ event: "disconnected", reason: "gone" })), [{ level: "warn", text: "Roon: disconnected: gone" }])
  assert.deepEqual(step(line({ event: "log", level: "error", message: "bad" })), [{ level: "error", text: "roon helper: bad" }])
  assert.deepEqual(step(line({ event: "log", level: "warn", message: "hm" })), [{ level: "warn", text: "roon helper: hm" }])
  assert.deepEqual(step(line({ event: "log", level: "debug", message: "x".repeat(600) })),
    [{ level: "info", text: "roon helper: " + "x".repeat(500) }])
  assert.deepEqual(step({ type: E.ROON_EXITED, code: 2 }), [{ level: "warn", text: "Roon helper exited (2); restarting" }])
  s = reduce(s, { type: E.UI_SETTINGS_CHANGED, patch: { roon: { enabled: false } } })
  assert.deepEqual(step({ type: E.ROON_EXITED, code: 0 }), [])
})

test("describe: Roon settings changed in the UI", () => {
  const s = reduce(initialState(), { type: E.SETTINGS_MISSING })
  const ch = (from, patch) => { const e = { type: E.UI_SETTINGS_CHANGED, patch: patch }; return describe(from, reduce(from, e), e) }
  assert.deepEqual(ch(s, { roon: { enabled: true } }), [{ level: "info", text: "Roon on" }])
  const on = reduce(s, { type: E.UI_SETTINGS_CHANGED, patch: { roon: { enabled: true, address: "core:9331", zone: "z1" } } })
  assert.deepEqual(ch(on, { roon: { enabled: false } }), [{ level: "info", text: "Roon off" }])
  assert.deepEqual(ch(s, { roon: { address: "core:9331" } }), [{ level: "info", text: "Roon Core: core:9331" }])
  assert.deepEqual(ch(on, { roon: { address: "" } }), [{ level: "info", text: "Roon Core: discovery" }])
  assert.deepEqual(ch(s, { roon: { zone: "z1" } }), [{ level: "info", text: "Roon zone: z1" }])
  assert.deepEqual(ch(on, { roon: { zone: "" } }), [{ level: "info", text: "Roon zone: named like the speaker" }])
  assert.deepEqual(ch(s, { roon: { mediaZone: "Desk" } }), [{ level: "info", text: "Roon media keys zone: Desk" }])
})
