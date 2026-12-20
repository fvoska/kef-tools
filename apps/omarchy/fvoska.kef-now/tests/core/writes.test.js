// Writes to the speaker: volume (coalesced, read again on failure), mute,
// power, inputs (with the 2000 ms cooldown), the OSD, and the selectors for
// them. Today's behavior: Service.qml write / setVolume / flushVolume /
// revertVolume / toggleMute (speaker path) / togglePower / selectSource /
// stepVolume / hotkeyMute / showOsd.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Rx = require("rxjs")
const { TestScheduler } = require("rxjs/testing")
const Model = require("../../Model.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { writesEffect } = require("../../core/effects/writes.js")
const { describe } = require("../../core/describe.js")
const sel = require("../../core/selectors.js")
const { fakePorts } = require("../helpers/ports.js")

const fixtures = path.resolve(__dirname, "../../../../macos/Tests/KefKitTests/Fixtures")
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"))

const ok = (json) => ({ ok: true, status: 200, json: json, text: json === undefined ? "" : JSON.stringify(json), dateMs: 0 })
const fail = (status, text) => ({ ok: false, status: status, json: null, text: text || "" })
const base = "http://kef.local:80"
const P = Model.paths

// A store with only the writes effect. connect() makes the speaker
// connection 1 connected, as the connection effect would.
function setup(options) {
  const o = options || {}
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity // the input cooldown is 2000 ms
  const ports = fakePorts({ now: () => scheduler.now() })
  const seen = []
  const recorder = (event$) => event$.pipe(Rx.tap((e) => seen.push(e)), Rx.ignoreElements())
  const store = createStore(ports, { scheduler: scheduler, effects: [recorder, writesEffect] })
  const dispatch = (e) => store.dispatch(e)
  const speaker = () => store.getState().speaker
  const http = () => ports.callsTo("http").map((c) => c.args[0])
  const writes = () => http().filter((r) => r.url === base + "/api/setData").map((r) => JSON.parse(r.body))
  const answer = (part, value) => ports.answer("http", (req) => (req.url + " " + (req.body || "")).indexOf(part) >= 0, value)
  const at = (ms, fn) => scheduler.schedule(fn, ms - scheduler.now())
  const run = () => scheduler.flush()
  const poll = (p, value) => dispatch({ type: E.SPEAKER_POLLED, generation: speaker().generation, items: [{ path: p, value: value }], at: scheduler.now() })
  const logLines = () => seen.filter((e) => e.type === E.LOG_LINE).map((e) => e.level + " " + e.text)
  dispatch({ type: E.SETTINGS_READ, text: JSON.stringify(Object.assign({ host: "kef.local" }, o.settings)) })
  const connect = () => {
    dispatch({ type: E.SPEAKER_CONNECTING, generation: 1 })
    dispatch({ type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q1" })
  }
  if (o.connected !== false) connect()
  return { scheduler, ports, store, dispatch, speaker, http, writes, answer, at, run, poll, seen, logLines, connect }
}

// ------------------------------------------------------------ volume

test("volumeSet 140 with maxVolume 100: volume 100 at once, then a setData POST", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 140 })
  assert.equal(t.speaker().volume, 100)
  const reqs = t.http()
  assert.equal(reqs.length, 1)
  assert.equal(reqs[0].method, "POST")
  assert.equal(reqs[0].url, base + "/api/setData")
  assert.equal(reqs[0].timeoutMs, 15000)
  assert.equal(reqs[0].maxBytes, 512 * 1024)
  assert.deepEqual(reqs[0].headers, { "Content-Type": "application/json" })
  assert.deepEqual(JSON.parse(reqs[0].body), { path: P.volume, roles: "value", value: { type: "i32_", i32_: 100 } })
})

test("volumeSet rounds, clamps at 0, and ignores a value that is not a number", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 12.6 })
  assert.equal(t.speaker().volume, 13)
  const before = t.store.getState()
  t.dispatch({ type: E.UI_VOLUME_SET, value: "loud" })
  assert.equal(t.store.getState(), before)
  assert.equal(t.writes().length, 1)
  const s = reduce(t.store.getState(), { type: E.UI_VOLUME_SET, value: -5 })
  assert.equal(s.speaker.volume, 0)
})

test("volumeSet withinLimits (the card's slider) stays within the volume limits; without it, only 0 … maxVolume", () => {
  const t = setup({ settings: { limitMin: 10, limitMax: 40 } })
  t.dispatch({ type: E.UI_VOLUME_SET, value: 70, withinLimits: true })
  assert.equal(t.speaker().volume, 40)
  assert.equal(t.writes()[0].value.i32_, 40)
  const low = reduce(t.store.getState(), { type: E.UI_VOLUME_SET, value: 3, withinLimits: true })
  assert.equal(low.speaker.volume, 10)
  // IPC setVolume: limits do not apply, as before.
  const ipc = reduce(t.store.getState(), { type: E.UI_VOLUME_SET, value: 70 })
  assert.equal(ipc.speaker.volume, 70)
  const bad = reduce(t.store.getState(), { type: E.UI_VOLUME_SET, value: "loud", withinLimits: true })
  assert.equal(bad, t.store.getState())
})

test("coalescing: 10, 11, 12, 13 within 50 ms while 10 is in flight → two writes, 10 then 13 after the reply + 100 ms", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 10 })
  t.at(10, () => t.dispatch({ type: E.UI_VOLUME_SET, value: 11 }))
  t.at(30, () => t.dispatch({ type: E.UI_VOLUME_SET, value: 12 }))
  t.at(50, () => t.dispatch({ type: E.UI_VOLUME_SET, value: 13 }))
  t.at(200, () => t.answer("i32_", ok(null)))
  let atGap = null
  t.at(299, () => { atGap = t.writes().length })
  t.run()
  assert.equal(t.speaker().volume, 13)
  assert.equal(atGap, 1, "the next write waits 100 ms after the reply")
  assert.deepEqual(t.writes().map((w) => w.value.i32_), [10, 13])
  // Nothing new after the second write: no third request.
  t.answer("i32_", ok(null))
  t.run()
  assert.equal(t.writes().length, 2)
})

test("coalescing: the second write starts exactly 100 ms after the first reply", () => {
  const t = setup()
  const sentAt = []
  t.ports.http = ((orig) => function (req) { sentAt.push(t.scheduler.now()); return orig(req) })(t.ports.http)
  t.dispatch({ type: E.UI_VOLUME_SET, value: 10 })
  t.at(5, () => t.dispatch({ type: E.UI_VOLUME_SET, value: 20 }))
  t.at(40, () => t.answer("i32_", ok(null)))
  t.run()
  assert.deepEqual(sentAt, [0, 140])
})

test("a volume write after the gap with no new value: nothing more; a later value writes at once", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 10 })
  t.answer("i32_", ok(null))
  t.run()
  assert.equal(t.writes().length, 1)
  t.dispatch({ type: E.UI_VOLUME_SET, value: 15 })
  assert.deepEqual(t.writes().map((w) => w.value.i32_), [10, 15])
})

test("a failed volume write: GET player:volume, the read value shows; lastError; its echo is discarded", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 40 })
  assert.equal(t.speaker().echoes[P.volume].length, 1)
  t.answer("i32_", fail(500, "boom"))
  assert.equal(t.speaker().lastError, "Write to player:volume failed (HTTP 500)")
  assert.equal(t.speaker().echoes[P.volume], undefined)
  const reads = t.http().filter((r) => r.url.indexOf("/api/getData") >= 0)
  assert.deepEqual(reads.map((r) => [r.method, r.url]), [["GET", base + "/api/getData?path=player%3Avolume&roles=value"]])
  t.answer("getData", ok(fixture("volume.json")))
  assert.equal(t.speaker().volume, 30)
})

test("the read after a failed volume write is not taken for an echo of an earlier write", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 10 })
  t.answer("i32_", ok(null))
  t.run()
  assert.equal(t.speaker().echoes[P.volume].length, 1, "the echo of 10 is still pending")
  t.dispatch({ type: E.UI_VOLUME_SET, value: 13 })
  t.answer("i32_", fail(500))
  assert.equal(t.speaker().volume, 13)
  t.answer("getData", ok({ type: "i32_", i32_: 10 }))
  assert.equal(t.speaker().volume, 10, "the speaker's value shows, not the failed 13")
  assert.equal(t.seen.filter((e) => e.type === E.SPEAKER_VOLUME_REVERTED).length, 1)
})

test("speaker/volumeReverted of an older connection, or without i32_, changes nothing", () => {
  const s0 = initialState()
  const st = Object.assign({}, s0, { speaker: Object.assign({}, s0.speaker, { generation: 2, connection: "connected", volume: 13 }) })
  assert.equal(reduce(st, { type: E.SPEAKER_VOLUME_REVERTED, generation: 1, value: { type: "i32_", i32_: 10 } }), st)
  assert.equal(reduce(st, { type: E.SPEAKER_VOLUME_REVERTED, generation: 2, value: null }), st)
  assert.equal(reduce(st, { type: E.SPEAKER_VOLUME_REVERTED, generation: 2, value: { type: "i32_", i32_: 9.6 } }).speaker.volume, 10)
})

test("a failed volume read after a failed write changes nothing", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 40 })
  t.answer("i32_", fail(0))
  assert.equal(t.speaker().lastError, "Write to player:volume failed")
  const before = t.store.getState()
  t.answer("getData", fail(500))
  assert.equal(t.store.getState(), before)
})

test("a successful write clears lastError; the speaker's echo of it is dropped", () => {
  const t = setup()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 40 })
  t.answer("i32_", fail(500))
  t.answer("getData", ok({ type: "i32_", i32_: 30 }))
  t.run()
  t.dispatch({ type: E.UI_VOLUME_SET, value: 45 })
  t.answer("i32_", ok(null))
  assert.equal(t.speaker().lastError, "")
  t.poll(P.volume, { type: "i32_", i32_: 45 })
  assert.equal(t.speaker().echoes[P.volume], undefined, "the echo is used up")
})

test("volumeStep up: Model.stepVolume with the step and the limits; the OSD shows the new level", () => {
  const t = setup({ settings: { volumeStep: 5, limitMax: 32 } })
  t.poll(P.volume, { type: "i32_", i32_: 30 })
  t.dispatch({ type: E.UI_VOLUME_STEP, direction: "up" })
  const expected = Model.stepVolume(30, "up", 5, 100, null, 32)
  assert.equal(expected, 32)
  assert.equal(t.speaker().volume, 32)
  assert.deepEqual(t.writes().map((w) => w.value.i32_), [32])
  assert.deepEqual(t.ports.callsTo("osd").map((c) => c.args[0]),
    [{ icon: "", value: "32", max: "100", progressText: "32", duration: "1200" }])
  assert.ok(t.seen.some((e) => e.type === E.OSD_SHOWN))
})

test("volumeStep down uses limitMin; nothing happens in standby or when not connected", () => {
  const t = setup({ settings: { volumeStep: 4, limitMin: 20 } })
  t.poll(P.volume, { type: "i32_", i32_: 22 })
  t.dispatch({ type: E.UI_VOLUME_STEP, direction: "down" })
  assert.equal(t.speaker().volume, 20)

  for (const t2 of [setup({ connected: false }), setup()]) {
    if (t2.speaker().connection === "connected") t2.poll(P.speakerStatus, { kefSpeakerStatus: "standby" })
    assert.equal(sel.acceptsVolumeWrites(t2.store.getState()), false)
    const n = t2.seen.length
    t2.dispatch({ type: E.UI_VOLUME_STEP, direction: "up" })
    assert.equal(t2.http().length, 0)
    assert.equal(t2.ports.callsTo("osd").length, 0)
    assert.deepEqual(t2.seen.slice(n).map((e) => e.type), [E.UI_VOLUME_STEP], "no event follows")
  }
})

test("the OSD while muted shows the mute icon and the device name (KEF if none)", () => {
  const s0 = initialState()
  const s = Object.assign({}, s0, { speaker: Object.assign({}, s0.speaker, { muted: true, deviceName: "Office" }) })
  assert.deepEqual(sel.osdPayload(s), { icon: "volume-muted", message: "Office", duration: "1200" })
  s.speaker.deviceName = ""
  assert.deepEqual(sel.osdPayload(s), { icon: "volume-muted", message: "KEF", duration: "1200" })
  const z = Object.assign({}, s0, { speaker: Object.assign({}, s0.speaker, { volume: 0, maxVolume: 0 }) })
  assert.deepEqual(sel.osdPayload(z), { icon: "", value: "0", max: "1", progressText: "0", duration: "1200" })
})

// ------------------------------------------------------------ mute

test("mute toggle: flips at once, writes bool_, tracks the echo; the speaker's echo is dropped", () => {
  const t = setup()
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  assert.equal(t.speaker().muted, true)
  assert.deepEqual(t.writes(), [{ path: P.mute, roles: "value", value: { type: "bool_", bool_: true } }])
  t.answer("bool_", ok(null))
  assert.equal(t.speaker().muted, true)
  assert.equal(t.ports.callsTo("osd").length, 0, "the card's toggle shows no OSD")
  t.poll(P.mute, { type: "bool_", bool_: true })
  assert.equal(t.speaker().echoes[P.mute], undefined)
})

test("mute toggle: a failed write puts the mute back and discards the echo", () => {
  const t = setup()
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  t.answer("bool_", fail(500))
  assert.equal(t.speaker().muted, false)
  assert.equal(t.speaker().echoes[P.mute], undefined)
  assert.equal(t.speaker().lastError, "Write to " + P.mute + " failed (HTTP 500)")
})

test("mute toggle with osd: the OSD shows the new mute", () => {
  const t = setup()
  t.dispatch({ type: E.UI_MUTE_TOGGLE, osd: true })
  assert.deepEqual(t.ports.callsTo("osd").map((c) => c.args[0]), [{ icon: "volume-muted", message: "KEF", duration: "1200" }])
})

test("mute toggle: nothing while the source holds the mute (muted AirPlay that plays)", () => {
  const t = setup()
  t.poll(P.playerData, Model.unwrap(fixture("player-data-airplay.json")))
  t.poll(P.mute, { type: "bool_", bool_: true })
  assert.equal(sel.muteHeldBySource(t.store.getState()), true)
  assert.equal(sel.muteRoute(t.store.getState()), "none")
  const before = t.store.getState()
  t.dispatch({ type: E.UI_MUTE_TOGGLE, osd: true })
  assert.equal(t.store.getState(), before)
  assert.equal(t.http().length, 0)
  assert.equal(t.ports.callsTo("osd").length, 0)
})

test("mute toggle: unmuted AirPlay is not held: it mutes", () => {
  const t = setup()
  t.poll(P.playerData, Model.unwrap(fixture("player-data-airplay.json")))
  assert.equal(sel.muteRoute(t.store.getState()), "speaker")
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  assert.equal(t.speaker().muted, true)
  assert.equal(t.writes().length, 1)
})

// ------------------------------------------------------------ power

test("power in standby: writes speakerStatus powerOn, no echo; logs power: wake", () => {
  const t = setup()
  t.poll(P.speakerStatus, { kefSpeakerStatus: "standby" })
  t.dispatch({ type: E.UI_POWER })
  assert.deepEqual(t.writes(), [{ path: P.speakerStatus, roles: "value", value: { type: "kefSpeakerStatus", kefSpeakerStatus: "powerOn" } }])
  assert.deepEqual(t.speaker().echoes, {})
  assert.deepEqual(t.logLines(), ["info power: wake"])
})

test("power while on: writes the standby source, no echo, no cooldown; logs power: standby", () => {
  const t = setup()
  t.dispatch({ type: E.UI_POWER })
  assert.deepEqual(t.writes(), [{ path: P.physicalSource, roles: "value", value: { type: "kefPhysicalSource", kefPhysicalSource: "standby" } }])
  t.answer("standby", ok(null))
  assert.deepEqual(t.speaker().echoes, {})
  assert.equal(t.speaker().switchingSource, false)
  assert.deepEqual(t.logLines(), ["info power: standby"])
})

// ------------------------------------------------------------ inputs

test("sourceSelect usb: writes; on success the row holds for 2000 ms", () => {
  const t = setup()
  t.poll(P.physicalSource, { kefPhysicalSource: "wifi" })
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "usb" })
  assert.deepEqual(t.writes(), [{ path: P.physicalSource, roles: "value", value: { type: "kefPhysicalSource", kefPhysicalSource: "usb" } }])
  assert.deepEqual(t.logLines(), ["info select input: usb"])
  assert.equal(t.speaker().switchingSource, false, "not before the reply")
  t.at(300, () => t.answer("usb", ok(null)))
  let held = null
  t.at(2299, () => { held = t.speaker().switchingSource })
  t.run()
  assert.equal(held, true)
  assert.equal(t.speaker().switchingSource, false)
  assert.equal(t.scheduler.now(), 2300)
})

test("sourceSelect: nothing during the cooldown, for an input that can't be selected, or for the current input", () => {
  const t = setup()
  t.poll(P.physicalSource, { kefPhysicalSource: "wifi" })
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "usb" })
  t.answer("usb", ok(null))
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "optical" })
  assert.equal(t.writes().length, 1, "cooldown")
  t.run()
  for (const raw of ["standby", "nonsense", "wifi"]) t.dispatch({ type: E.UI_SOURCE_SELECT, raw: raw })
  assert.equal(t.writes().length, 1)
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "optical" })
  assert.equal(t.writes().length, 2)
})

test("sourceSelect: a failed write starts no cooldown", () => {
  const t = setup()
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "usb" })
  t.answer("usb", fail(500))
  assert.equal(t.speaker().switchingSource, false)
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "usb" })
  assert.equal(t.writes().length, 2)
})

test("sourceSelect: the current input in standby wakes the speaker (it writes)", () => {
  const t = setup()
  t.poll(P.physicalSource, { kefPhysicalSource: "usb" })
  t.poll(P.speakerStatus, { kefSpeakerStatus: "standby" })
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "usb" })
  assert.equal(t.writes().length, 1)
})

// ------------------------------------------------------------ not connected, older connections

test("writes while not connected: no request, no change, a warn line per write", () => {
  const t = setup({ connected: false })
  t.dispatch({ type: E.UI_VOLUME_SET, value: 20 })
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  t.dispatch({ type: E.UI_POWER })
  t.dispatch({ type: E.UI_SOURCE_SELECT, raw: "usb" })
  t.run()
  assert.equal(t.http().length, 0)
  assert.equal(t.speaker().volume, 0)
  assert.equal(t.speaker().muted, false)
  assert.deepEqual(t.logLines(), [
    "warn write skipped, not connected: player:volume value {\"type\":\"i32_\",\"i32_\":20}",
    "warn write skipped, not connected: settings:/mediaPlayer/mute value {\"type\":\"bool_\",\"bool_\":true}",
    "info power: standby",
    "warn write skipped, not connected: settings:/kef/play/physicalSource value {\"type\":\"kefPhysicalSource\",\"kefPhysicalSource\":\"standby\"}",
    "info select input: usb",
    "warn write skipped, not connected: settings:/kef/play/physicalSource value {\"type\":\"kefPhysicalSource\",\"kefPhysicalSource\":\"usb\"}"
  ])
})

test("a write reply from an older connection changes nothing and logs nothing", () => {
  const t = setup()
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  t.dispatch({ type: E.SPEAKER_CONNECTING, generation: 2 })
  const before = t.store.getState()
  const done = t.seen.length
  t.answer("bool_", fail(500))
  assert.equal(t.store.getState(), before)
  const doneEvent = t.seen.slice(done).find((e) => e.type === E.SPEAKER_WRITE_DONE)
  assert.equal(doneEvent.generation, 1)
  assert.deepEqual(describe(before, before, doneEvent), [])
  // No read again for a failed volume write of an older connection either.
  t.dispatch({ type: E.SPEAKER_SUBSCRIBED, generation: 2, queueId: "q2" })
  t.dispatch({ type: E.UI_VOLUME_SET, value: 5 })
  t.dispatch({ type: E.SPEAKER_CONNECTING, generation: 3 })
  t.answer("i32_", fail(500))
  assert.equal(t.http().filter((r) => r.url.indexOf("getData") >= 0).length, 0)
})

// ------------------------------------------------------------ log lines

test("log lines: write and its answer (info); volume writes only when they fail (error)", () => {
  const s = initialState()
  const st = Object.assign({}, s, { speaker: Object.assign({}, s.speaker, { generation: 1, connection: "connected" }) })
  const mute = { path: P.mute, roles: "value", value: Model.boolEnvelope(true), trackEcho: true, generation: 1 }
  const vol = { path: P.volume, roles: "value", value: Model.i32(7), trackEcho: true, generation: 1 }
  const lines = (e) => describe(st, st, e).map((l) => l.level + " " + l.text)
  assert.deepEqual(lines(Object.assign({ type: E.SPEAKER_WRITE_SENT, at: 0 }, mute)),
    ["info write settings:/mediaPlayer/mute value {\"type\":\"bool_\",\"bool_\":true}"])
  assert.deepEqual(lines(Object.assign({ type: E.SPEAKER_WRITE_DONE, ok: true, status: 200, text: "null" }, mute)), ["info   -> HTTP 200 null"])
  assert.deepEqual(lines(Object.assign({ type: E.SPEAKER_WRITE_DONE, ok: false, status: 0, text: "" }, mute)),
    ["error write settings:/mediaPlayer/mute value {\"type\":\"bool_\",\"bool_\":true} failed: no answer"])
  assert.deepEqual(lines(Object.assign({ type: E.SPEAKER_WRITE_SENT, at: 0 }, vol)), [])
  assert.deepEqual(lines(Object.assign({ type: E.SPEAKER_WRITE_DONE, ok: true, status: 200, text: "" }, vol)), [])
  assert.deepEqual(lines(Object.assign({ type: E.SPEAKER_WRITE_DONE, ok: false, status: 500, text: "x".repeat(300) }, vol)),
    ["error write player:volume value {\"type\":\"i32_\",\"i32_\":7} failed: HTTP 500 " + "x".repeat(200)])
})

test("log lines: a failed write shows in the card, then the failed write", () => {
  const t = setup()
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  const prev = t.store.getState()
  const done = { type: E.SPEAKER_WRITE_DONE, generation: 1, path: P.mute, roles: "value", value: Model.boolEnvelope(true), trackEcho: true, ok: false, status: 500, text: "" }
  const next = reduce(prev, done)
  assert.deepEqual(describe(prev, next, done).map((l) => l.text), [
    "mute: off",
    "shown in the card: Write to settings:/mediaPlayer/mute failed (HTTP 500)",
    "write settings:/mediaPlayer/mute value {\"type\":\"bool_\",\"bool_\":true} failed: HTTP 500"
  ])
})

// ------------------------------------------------------------ selectors

test("selectors: limitRange, limitsActive, availableSources, ledColor", () => {
  const s0 = initialState()
  const st = (speaker, settings) => Object.assign({}, s0, {
    speaker: Object.assign({}, s0.speaker, speaker), settings: Object.assign({}, s0.settings, settings)
  })
  assert.deepEqual(sel.limitRange(st({ maxVolume: 80 }, {})), Model.limitRange(80, null, null))
  assert.deepEqual(sel.limitRange(st({ maxVolume: 80 }, { limitMin: 10, limitMax: 50 })), { min: 10, max: 50 })
  assert.deepEqual(sel.limitRange(st({ maxVolume: 80 }, { limitMin: 0, limitMax: -1 })), { min: 0, max: 80 })
  assert.equal(sel.limitsActive(st({}, {})), false)
  assert.equal(sel.limitsActive(st({}, { limitMin: 0 })), true)
  assert.equal(sel.limitsActive(st({}, { limitMax: 40 })), true)
  assert.deepEqual(sel.availableSources(st({ source: "usb" })), Model.availableSources("usb"))
  assert.deepEqual(sel.availableSources(st({ source: "standby" })), Model.availableSources("standby"))
  assert.equal(sel.ledColor(st({ source: "usb" })), Model.ledColor("usb", false, ""))
  assert.equal(sel.ledColor(st({ source: "usb", status: "standby" })), Model.ledColor("usb", true, ""))
  const np = Object.assign({}, s0.speaker.nowPlaying, { serviceID: "spotify" })
  assert.equal(sel.ledColor(st({ source: "wifi", nowPlaying: np })), Model.ledColor("wifi", false, "spotify"))
})
