// The EQ: reading, writing the whole block safely, and what the window shows.
const test = require("node:test")
const assert = require("node:assert/strict")
const { TestScheduler } = require("rxjs/testing")
const { E } = require("../../core/events.js")
const { createStore } = require("../../core/store.js")
const { speakerEffect } = require("../../core/effects/speaker.js")
const { eqEffect } = require("../../core/effects/eq.js")
const sel = require("../../core/selectors.js")
const { fakePorts } = require("../helpers/ports.js")
const { fakeSpeaker } = require("../helpers/fake-speaker.js")

function setup(options) {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity
  const speaker = fakeSpeaker(scheduler, options)
  const ports = fakePorts({ now: () => scheduler.now(), http: speaker.http })
  const store = createStore(ports, { scheduler: scheduler, effects: [speakerEffect, eqEffect] })
  // Runs the clock `ms` further (a flush would never end: the queue polls on).
  const wait = (ms) => {
    const end = scheduler.now() + ms
    while (scheduler.actions.length > 0 && scheduler.actions[0].delay <= end) {
      const action = scheduler.actions.shift()
      scheduler.frame = action.delay
      action.execute(action.state, action.delay)
    }
    scheduler.frame = end
  }
  const send = (type, payload) => store.dispatch(Object.assign({ type: type }, payload))
  send(E.SETTINGS_READ, { text: JSON.stringify({ host: "kef.local" }) })
  wait(100)
  const view = () => sel.views(store.getState(), {}).eq
  const row = (id) => view().groups.flatMap((g) => g.rows).find((r) => r.id === id)
  return { speaker, store, send, wait, view, row, eq: () => store.getState().eq }
}
const opened = (options) => { const t = setup(options); t.send(E.UI_EQ_OPEN); t.wait(200); return t }

test("nothing is read until the window opens, and polling stops when it closes", () => {
  const t = setup()
  t.wait(10000)
  assert.equal(t.speaker.reads, 0)
  assert.deepEqual(t.view(), { open: false })
  t.send(E.UI_EQ_OPEN)
  t.wait(6500)
  assert.equal(t.speaker.reads, 3)
  assert.equal(t.view().ready, true)
  t.send(E.UI_EQ_CLOSE)
  t.wait(20000)
  assert.equal(t.speaker.reads, 3)
})

test("a change shows at once, and reaches the speaker with everything else kept", () => {
  const t = opened()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 1.5 } })
  assert.equal(t.row("treble").text, "+1.5 dB")
  assert.equal(t.speaker.eq.trebleAmount, 0)
  t.wait(1000)
  assert.equal(t.speaker.eq.trebleAmount, 1.5)
  assert.equal(t.speaker.eq.later, 1)
  assert.deepEqual(t.eq().pending, {})
  assert.equal(t.view().statusText, null)
})

test("KEF Connect changes one field while we write another: both stay", () => {
  const t = opened()
  t.speaker.eq = Object.assign({}, t.speaker.eq, { wallMode: true })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: -1 } })
  t.wait(1000)
  assert.equal(t.speaker.eq.wallMode, true)
  assert.equal(t.speaker.eq.trebleAmount, -1)
  assert.equal(t.row("wall").on, true)
})

test("a change made in KEF Connect shows within the poll time", () => {
  const t = opened()
  t.speaker.eq = Object.assign({}, t.speaker.eq, { bassExtension: "extra" })
  t.wait(3200)
  assert.equal(t.row("bass").value, "extra")
})

test("dragging sends few writes and ends on the last value", () => {
  const t = opened()
  for (let i = 1; i <= 40; i++) { t.send(E.UI_EQ_SET, { values: { deskMode: true, deskModeSetting: -i / 4 } }); t.wait(16) }
  t.wait(1500)
  assert.equal(t.speaker.eq.deskModeSetting, -10)
  assert.ok(t.speaker.eqWrites.length <= 5, "writes: " + t.speaker.eqWrites.length)
})

test("a refused write says so and shows the speaker's value again", () => {
  const t = opened({ refuse: 401 })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(1000)
  assert.equal(t.row("treble").value, 0)
  assert.deepEqual(t.view().statusText, { key: "eq.writeFailed", args: ["HTTP 401 no"] })
})

test("a write the speaker takes but never applies is a failure", () => {
  const t = opened({ applyMs: 1e9 })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(4000)
  assert.equal(t.row("treble").value, 0)
  assert.equal(t.view().problem, true)
})

test("the older format is found and written with list positions", () => {
  const t = opened({ version: 1, eq: { trebleAmount: 8, deskModeSetting: 14, wallModeSetting: 20, balance: 30, highPassModeFreq: 9, subOutLPFreq: 8, subwooferGain: 10 } })
  assert.equal(t.row("treble").value, 0)
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 3 } })
  t.wait(1000)
  assert.equal(t.speaker.eq.trebleAmount, 16)
  assert.equal(t.row("treble").value, 3)
})

test("a speaker without an EQ path we know: a message, no controls", () => {
  const t = opened({ version: 0 })
  assert.equal(t.view().ready, false)
  assert.deepEqual(t.view().statusText, { key: "eq.missing", args: ["HTTP 500"] })
})

test("reset puts back the EQ from when the window opened", () => {
  const t = opened({ eq: { trebleAmount: -1 } })
  assert.equal(t.view().canReset, false)
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2, wallMode: true } })
  t.wait(1000)
  assert.equal(t.view().canReset, true)
  t.send(E.UI_EQ_RESET)
  t.wait(1000)
  assert.equal(t.speaker.eq.trebleAmount, -1)
  assert.equal(t.speaker.eq.wallMode, false)
  assert.equal(t.view().canReset, false)
})

test("the ranges are the speaker's when it gives them", () => {
  const t = opened({ rows: [{ name: "trebleAmount", descriptor: { range: { min: -2, max: 2, step: 0.5 } } }] })
  assert.deepEqual([t.row("treble").from, t.row("treble").to, t.row("treble").step], [-2, 2, 0.5])
  assert.equal(t.row("desk").from, -10)
})

test("dB values are sent with a decimal point", () => {
  const t = opened()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 1 } })
  t.wait(1000)
  assert.match(t.speaker.bodies[0], /"trebleAmount":1\.0/)
  assert.match(t.speaker.bodies[0], /"deskModeSetting":-3\.0/)
})

test("the user's assumptions apply while running", () => {
  const t = setup()
  t.send(E.ASSUMPTIONS_READ, { text: '{"eqPathV2": "kef:other"}' })
  t.send(E.UI_EQ_OPEN)
  t.wait(200)
  assert.equal(t.view().ready, false)
})
