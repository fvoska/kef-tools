// The store: synchronous dispatch, effects fed back in order, a trampoline
// for events effects emit while a dispatch runs.
const test = require("node:test")
const assert = require("node:assert/strict")
const { of, map, filter, mergeMap, timer } = require("rxjs")
const { TestScheduler } = require("rxjs/testing")
const { E } = require("../../core/events.js")
const { initialState } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { fakePorts } = require("../helpers/ports.js")

const open = { type: E.UI_SETTINGS_OPEN }
const close = { type: E.UI_SETTINGS_CLOSE }

test("getState() right after dispatch reflects the event", () => {
  const store = createStore(fakePorts(), { effects: [] })
  assert.deepEqual(store.getState(), initialState())
  store.dispatch(open)
  assert.equal(store.getState().ui.settingsOpen, true)
})

test("state$ replays the current state to a new subscriber", () => {
  const store = createStore(fakePorts(), { effects: [] })
  store.dispatch(open)
  let got = null
  store.state$.subscribe((s) => { got = s }).unsubscribe()
  assert.equal(got.ui.settingsOpen, true)
})

test("state$ does not emit when an event changes nothing", () => {
  const store = createStore(fakePorts(), { effects: [] })
  const seen = []
  store.state$.subscribe((s) => seen.push(s))
  store.dispatch(close)
  store.dispatch({ type: "unknown/event" })
  assert.equal(seen.length, 1)
})

test("effects get (event$, state$, ports, scheduler); their events are dispatched", () => {
  const ports = fakePorts()
  const scheduler = new TestScheduler(assert.deepEqual)
  let args = null
  const fx = (event$, state$, p, s) => {
    args = { state$, p, s }
    return event$.pipe(filter((e) => e.type === "test/ping"), map(() => open))
  }
  const store = createStore(ports, { scheduler: scheduler, effects: [fx] })
  assert.equal(args.p, ports)
  assert.equal(args.s, scheduler)
  store.dispatch({ type: "test/ping" })
  assert.equal(store.getState().ui.settingsOpen, true)
})

test("events an effect emits during a dispatch run after it, in order, not nested", () => {
  const log = []
  // A ping makes two follow-ups at once; each follow-up opens or closes the
  // settings, so the state shows which of them has been reduced.
  const fx = (event$) => event$.pipe(
    filter((e) => e.type === "test/ping"),
    mergeMap(() => of({ type: E.UI_SETTINGS_OPEN, tag: "a" }, { type: E.UI_SETTINGS_CLOSE, tag: "b" })))
  // Subscribed after fx: with nested dispatch it would see "a" before "ping".
  const watch = (event$) => {
    event$.subscribe((e) => log.push((e.tag || e.type) + " open=" + store.getState().ui.settingsOpen))
    return of()
  }
  const store = createStore(fakePorts(), { effects: [fx, watch] })
  store.dispatch({ type: "test/ping" })
  assert.deepEqual(log, ["test/ping open=false", "a open=true", "b open=false"])
  // When dispatch returned, "b" had been reduced.
  assert.equal(store.getState().ui.settingsOpen, false)
})

test("a failing effect is logged and restarted; the other effects go on", () => {
  const ports = fakePorts()
  let failing = 0
  let healthy = 0
  const flaky = function flaky(event$) {
    return event$.pipe(filter((e) => e.type === "test/boom"), mergeMap(() => {
      failing++
      throw new Error("bad port")
    }))
  }
  const steady = (event$) => event$.pipe(filter((e) => e.type === "test/boom"),
    map(() => { healthy++; return { type: "test/none" } }))
  const store = createStore(ports, { effects: [flaky, steady] })
  store.dispatch({ type: "test/boom" })
  store.dispatch({ type: "test/boom" })
  assert.equal(failing, 2) // reacts again after its failure
  assert.equal(healthy, 2)
  const warns = ports.callsTo("warn").map((c) => c.args[0])
  assert.equal(warns.length, 2)
  assert.match(warns[0], /flaky failed: Error: bad port/)
})

test("an effect that fails when it starts is stopped after a few tries", () => {
  const ports = fakePorts()
  let starts = 0
  const broken = function broken() { starts++; throw new Error("no") }
  let healthy = 0
  const steady = (event$) => event$.pipe(map(() => { healthy++; return { type: "test/none" } }), filter(() => false))
  const store = createStore(ports, { effects: [broken, steady] })
  store.dispatch({ type: "test/x" })
  assert.equal(starts, 3)
  assert.equal(healthy, 1)
  assert.match(ports.callsTo("warn").pop().args[0], /broken stopped/)
})

test("an effect sees the state after the event it reacts to", () => {
  let seenOpen = null
  const fx = (event$, state$) => {
    state$.subscribe((s) => { seenOpen = s.ui.settingsOpen })
    return of()
  }
  const store = createStore(fakePorts(), { effects: [fx] })
  store.dispatch(open)
  assert.equal(seenOpen, true)
})

test("effects use the given scheduler for time", () => {
  const scheduler = new TestScheduler(assert.deepEqual)
  const fx = (event$, state$, ports, s) => event$.pipe(
    filter((e) => e.type === "test/later"), mergeMap(() => timer(500, s)), map(() => open))
  const store = createStore(fakePorts(), { scheduler: scheduler, effects: [fx] })
  store.dispatch({ type: "test/later" })
  scheduler.flush()
  assert.equal(store.getState().ui.settingsOpen, true)
  assert.equal(scheduler.now(), 500)
})

test("dispose() stops the effects", () => {
  const scheduler = new TestScheduler(assert.deepEqual)
  const fx = (event$, state$, ports, s) => event$.pipe(
    filter((e) => e.type === "test/later"), mergeMap(() => timer(500, s)), map(() => open))
  const store = createStore(fakePorts(), { scheduler: scheduler, effects: [fx] })
  store.dispatch({ type: "test/later" })
  store.dispose()
  scheduler.flush()
  assert.equal(store.getState().ui.settingsOpen, false)
})

test("the default effects include the settings save", () => {
  const ports = fakePorts({ saveSettings: () => of(true) })
  const scheduler = new TestScheduler(assert.deepEqual)
  const store = createStore(ports, { scheduler: scheduler })
  store.dispatch({ type: E.SETTINGS_MISSING })
  scheduler.flush()
  assert.equal(ports.callsTo("saveSettings").length, 1)
})

test("index.js exports the store API", () => {
  const core = require("../../core/index.js")
  for (const k of ["createStore", "E", "reduce", "initialState", "installTimers", "Model", "Rx"]) {
    assert.ok(core[k], k)
  }
})
