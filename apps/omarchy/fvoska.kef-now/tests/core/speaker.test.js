// Speaker slice (apply, echoes, generations), the connection effect
// (subscribe, poll, backoff, host change) and the selectors on top. Today's
// behavior: Service.qml restart / subscribe / poll / disconnected /
// refreshAll / consumeEcho / apply.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { TestScheduler } = require("rxjs/testing")
const Model = require("../../Model.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { speakerEffect } = require("../../core/effects/speaker.js")
const { describe } = require("../../core/describe.js")
const sel = require("../../core/selectors.js")
const { fakePorts } = require("../helpers/ports.js")

const fixtures = path.resolve(__dirname, "../../../../macos/Tests/KefKitTests/Fixtures")
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"))

const ok = (json) => ({ ok: true, status: 200, json: json, text: JSON.stringify(json), dateMs: 0 })
const fail = (status, text) => ({ ok: false, status: status, json: null, text: text || "" })
const base = "http://kef.local:80"

function setup(host) {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity // the backoff runs to 15 s
  const ports = fakePorts({ now: () => scheduler.now() })
  const store = createStore(ports, { scheduler: scheduler, effects: [speakerEffect] })
  const http = () => ports.callsTo("http").map((c) => c.args[0])
  const answer = (part, value) => ports.answer("http", (req) => req.url.indexOf(part) >= 0, value)
  const setHost = (h) => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { host: h } })
  const speaker = () => store.getState().speaker
  if (host !== undefined) store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify({ host: host }) })
  return { scheduler, ports, store, http, answer, setHost, speaker }
}

// A state whose speaker is connection `generation`, with `patch` applied.
function speakerState(patch) {
  const s = initialState()
  return Object.assign({}, s, { speaker: Object.assign({}, s.speaker, { generation: 1, connection: "connected" }, patch) })
}
const polled = (items, at, generation) => ({ type: E.SPEAKER_POLLED, generation: generation || 1, items: items, at: at || 0 })
const one = (p, value, at) => polled([{ path: p, value: value }], at)

// ------------------------------------------------------------ connection

test("host set: speaker/connecting, then a subscribe POST to the event queue", () => {
  const { http, speaker } = setup("kef.local")
  assert.equal(speaker().connection, "connecting")
  assert.equal(speaker().generation, 1)
  const reqs = http()
  assert.equal(reqs.length, 1)
  assert.equal(reqs[0].method, "POST")
  assert.equal(reqs[0].url, base + "/api/event/modifyQueue")
  assert.equal(reqs[0].timeoutMs, 15000)
  assert.equal(reqs[0].maxBytes, 512 * 1024)
  assert.deepEqual(reqs[0].headers, { "Content-Type": "application/json" })
  assert.deepEqual(JSON.parse(reqs[0].body), {
    subscribe: Model.subscribedPaths.map((p) => ({ path: p, type: "itemWithValue" })), unsubscribe: []
  })
})

test("no host: idle, no requests, no events", () => {
  const { http, speaker, store } = setup()
  assert.equal(speaker().connection, "idle")
  store.dispatch({ type: E.SETTINGS_MISSING })
  assert.equal(speaker().connection, "idle")
  assert.equal(speaker().generation, 0)
  assert.equal(http().length, 0)
})

test("subscribed: connected, a getData per subscribed path, then a long poll", () => {
  const { http, answer, speaker } = setup("kef.local")
  answer("modifyQueue", ok("q 1"))
  assert.equal(speaker().connection, "connected")
  assert.equal(speaker().queueId, "q 1")
  const reqs = http().slice(1)
  const reads = reqs.filter((r) => r.url.indexOf("/api/getData") >= 0)
  assert.deepEqual(reads.map((r) => r.url),
    Model.subscribedPaths.map((p) => base + "/api/getData?path=" + encodeURIComponent(p) + "&roles=value"))
  reads.forEach((r) => { assert.equal(r.method, "GET"); assert.equal(r.timeoutMs, 15000); assert.equal(r.maxBytes, 512 * 1024); assert.equal(r.body, undefined) })
  const polls = reqs.filter((r) => r.url.indexOf("pollQueue") >= 0)
  assert.deepEqual(polls.map((r) => r.url), [base + "/api/event/pollQueue?queueId=q%201&timeout=10"])
  assert.equal(polls[0].timeoutMs, 15000)
  assert.equal(polls[0].maxBytes, 512 * 1024)
})

test("a subscribe reply that is not a string, or is empty, is a failure", () => {
  for (const reply of [ok(["x"]), ok(""), fail(200)]) {
    const { answer, speaker } = setup("kef.local")
    answer("modifyQueue", reply)
    assert.equal(speaker().connection, "reconnecting")
  }
})

test("getData replies are applied (unwrapped); a failed read changes nothing", () => {
  const { answer, speaker } = setup("kef.local")
  answer("modifyQueue", ok("q1"))
  answer("getData?path=player%3Avolume", ok(fixture("volume.json")))
  assert.equal(speaker().volume, 30)
  const before = speaker()
  answer("getData?path=settings%3A%2FmediaPlayer%2Fmute", fail(500, "boom"))
  assert.equal(speaker(), before)
})

test("a poll reply is applied, and the next poll starts", () => {
  const { scheduler, answer, speaker, ports } = setup("kef.local")
  answer("modifyQueue", ok("q1"))
  scheduler.schedule(() => {}, 1234)
  scheduler.flush()
  answer("pollQueue", ok(fixture("poll-events.json")))
  assert.equal(speaker().volume, 42)
  assert.deepEqual(speaker().playTime, { ms: 59172, at: 1234 })
  assert.equal(ports.open("http").filter((c) => c.args[0].url.indexOf("pollQueue") >= 0).length, 1)
  answer("pollQueue", ok([]))
  assert.equal(ports.open("http").filter((c) => c.args[0].url.indexOf("pollQueue") >= 0).length, 1)
})

test("a poll reply applies at most 200 items; items without a path are skipped", () => {
  const { answer, speaker } = setup("kef.local")
  answer("modifyQueue", ok("q1"))
  const items = [null, { itemValue: { i32_: 5 } }]
  for (let i = 0; i < 250; i++) items.push({ path: "player:volume", itemValue: { type: "i32_", i32_: i } })
  answer("pollQueue", ok(items))
  assert.equal(speaker().volume, 197) // items 0 and 1 count toward the 200
})

test("failure: lost, reconnecting; retries after 1, 2, 4, 8, 15, 15 s; back to 1 s after a subscribe", () => {
  const { scheduler, answer, speaker, ports } = setup("kef.local")
  const times = []
  for (let i = 0; i < 7; i++) {
    times.push(scheduler.now())
    answer("modifyQueue", i === 0 ? fail(0) : fail(500, "busy"))
    assert.equal(speaker().connection, "reconnecting")
    scheduler.flush()
  }
  assert.equal(speaker().detail, "HTTP 500")
  assert.deepEqual(times.slice(1).map((t, i) => t - times[i]), [1000, 2000, 4000, 8000, 15000, 15000])
  const t = scheduler.now()
  answer("modifyQueue", ok("q2"))
  assert.equal(speaker().connection, "connected")
  assert.equal(speaker().backoff, 1)
  answer("pollQueue", fail(0))
  assert.equal(speaker().connection, "reconnecting")
  assert.equal(speaker().detail, "no answer")
  scheduler.flush()
  assert.equal(scheduler.now() - t, 1000)
  assert.equal(ports.open("http").filter((c) => c.args[0].url.indexOf("modifyQueue") >= 0).length, 1)
})

test("an http port that errors or completes empty is no answer", () => {
  const { throwError, EMPTY } = require("rxjs")
  for (const reply of [() => throwError(() => new Error("x")), () => EMPTY]) {
    const scheduler = new TestScheduler(assert.deepEqual)
    const ports = fakePorts({ http: reply })
    const store = createStore(ports, { scheduler: scheduler, effects: [speakerEffect] })
    store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
    assert.equal(store.getState().speaker.connection, "reconnecting")
    assert.equal(store.getState().speaker.detail, "no answer")
  }
})

test("Review Focus 1: a host change cancels the old host's requests; its replies are never applied", () => {
  const { answer, speaker, setHost, ports, http } = setup("kef.local")
  answer("modifyQueue", ok("qA"))
  const pollA = ports.open("http").find((c) => c.args[0].url.indexOf("pollQueue") >= 0)
  const readA = ports.open("http").find((c) => c.args[0].url.indexOf("getData") >= 0)
  setHost("other.local")
  assert.equal(pollA.subject.observed, false, "A's poll is unsubscribed (aborted)")
  assert.equal(readA.subject.observed, false, "A's reads are unsubscribed (aborted)")
  assert.equal(speaker().generation, 2)
  assert.equal(speaker().connection, "connecting")
  assert.equal(http().slice(-1)[0].url, "http://other.local:80/api/event/modifyQueue")
  // A's reply arrives anyway: nothing listens.
  pollA.subject.next(ok([{ path: "player:volume", itemValue: { type: "i32_", i32_: 77 } }]))
  assert.equal(speaker().volume, 0)
  // And a reply event of the old generation is dropped by the reducer.
  const state = speakerState({ generation: 2 })
  assert.equal(reduce(state, one("player:volume", { type: "i32_", i32_: 77 })), state)
  assert.equal(reduce(state, { type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "qA" }), state)
  assert.equal(reduce(state, { type: E.SPEAKER_LOST, generation: 1, reason: "no answer" }), state)
  assert.equal(reduce(state, { type: E.SPEAKER_READ, generation: 1, path: "player:volume", value: { i32_: 77 }, at: 0 }), state)
})

test("host set to empty: idle, the old requests are cancelled, no new ones", () => {
  const { answer, speaker, setHost, ports, http } = setup("kef.local")
  answer("modifyQueue", ok("qA"))
  const n = http().length
  setHost("")
  assert.equal(speaker().connection, "idle")
  assert.equal(speaker().generation, 2)
  assert.equal(http().length, n)
  assert.ok(ports.callsTo("http").every((c) => !c.subject.observed))
})

test("host changed while a retry waits: the wait is cancelled", () => {
  const { scheduler, answer, setHost, http } = setup("kef.local")
  answer("modifyQueue", fail(500))
  setHost("")
  scheduler.flush()
  assert.equal(http().length, 1)
})

test("speaker/connecting resets the per-connection fields", () => {
  const s = speakerState({ queueId: "q", backoff: 8, loadedNowPlaying: true, lastError: "x", detail: "HTTP 500", volume: 30 })
  const t = reduce(s, { type: E.SPEAKER_CONNECTING, generation: 5 }).speaker
  assert.deepEqual([t.generation, t.connection, t.queueId, t.backoff, t.loadedNowPlaying, t.lastError, t.detail, t.volume],
    [5, "connecting", "", 1, false, "", "", 30])
})

// ------------------------------------------------------------ apply rules

test("apply: volume rounded, mute, maximumVolume only > 0", () => {
  let s = speakerState()
  s = reduce(s, one("player:volume", { type: "i32_", i32_: 41.6 }))
  assert.equal(s.speaker.volume, 42)
  assert.equal(reduce(s, one("player:volume", { bool_: true })), s)
  s = reduce(s, one(Model.paths.mute, fixture("mute.json")[0]))
  assert.equal(s.speaker.muted, false)
  s = reduce(s, one(Model.paths.mute, { type: "bool_", bool_: true }))
  assert.equal(s.speaker.muted, true)
  assert.equal(reduce(s, one(Model.paths.maximumVolume, { i32_: 0 })).speaker.maxVolume, 100)
  assert.equal(reduce(s, one(Model.paths.maximumVolume, { i32_: 80.4 })).speaker.maxVolume, 80)
})

test("apply: source to 40, status to 40 or empty, deviceName to 80", () => {
  let s = speakerState()
  s = reduce(s, one(Model.paths.physicalSource, { kefPhysicalSource: "x".repeat(50) }))
  assert.equal(s.speaker.source, "x".repeat(40))
  assert.equal(reduce(s, one(Model.paths.physicalSource, {})).speaker.source, "x".repeat(40))
  s = reduce(s, one(Model.paths.speakerStatus, { kefSpeakerStatus: "s".repeat(50) }))
  assert.equal(s.speaker.status, "s".repeat(40))
  assert.equal(reduce(s, one(Model.paths.speakerStatus, null)).speaker.status, "")
  s = reduce(s, one(Model.paths.deviceName, { string_: "d".repeat(90) }))
  assert.equal(s.speaker.deviceName, "d".repeat(80))
})

test("apply: playerData (AirPlay fixture) via Model.parseNowPlaying, loadedNowPlaying true", () => {
  const data = fixture("player-data-airplay.json")
  const s = reduce(speakerState(), { type: E.SPEAKER_READ, generation: 1, path: Model.paths.playerData, value: Model.unwrap(data), at: 0 })
  assert.deepEqual(s.speaker.nowPlaying, Model.parseNowPlaying(Model.unwrap(data)))
  assert.equal(s.speaker.nowPlaying.title, "Dr. Music")
  assert.equal(s.speaker.loadedNowPlaying, true)
})

test("apply: playTime takes the event's at; networkInfo via Model.networkMedium", () => {
  let s = reduce(speakerState(), one(Model.paths.playTime, { i64_: 5000 }, 777))
  assert.deepEqual(s.speaker.playTime, { ms: 5000, at: 777 })
  s = reduce(s, one(Model.paths.networkInfo, fixture("network-info-wired.json")))
  assert.equal(s.speaker.medium, "ethernet")
})

test("an event that changes nothing keeps the same state object", () => {
  const s = reduce(speakerState(), one("player:volume", { i32_: 30 }))
  assert.equal(reduce(s, one("player:volume", { i32_: 30 })), s)
  assert.equal(reduce(s, one("unknown:path", { i32_: 1 })), s)
})

// ------------------------------------------------------------ echoes

const echo = (value, at) => ({ "player:volume": [{ value: value, at: at }] })

test("echo: the same value within 2000 ms is dropped once and uses the entry up", () => {
  let s = speakerState({ volume: 40, echoes: echo({ type: "i32_", i32_: 40 }, 1000) })
  s = reduce(s, one("player:volume", { i32_: 40, type: "i32_" }, 3000))
  assert.deepEqual(s.speaker.echoes, {})
  assert.equal(s.speaker.volume, 40)
  const t = speakerState({ volume: 50, echoes: echo({ type: "i32_", i32_: 40 }, 1000) })
  const u = reduce(t, one("player:volume", { type: "i32_", i32_: 40 }, 2000))
  assert.equal(u.speaker.volume, 50, "echo dropped: volume stays")
  assert.deepEqual(u.speaker.echoes, {})
  assert.equal(reduce(u, one("player:volume", { type: "i32_", i32_: 40 }, 2100)).speaker.volume, 40)
})

test("echo: an older entry is ignored and removed; another value keeps a young entry", () => {
  const s = speakerState({ volume: 50, echoes: echo({ type: "i32_", i32_: 40 }, 1000) })
  const old = reduce(s, one("player:volume", { type: "i32_", i32_: 40 }, 3001))
  assert.equal(old.speaker.volume, 40)
  assert.deepEqual(old.speaker.echoes, {})
  const other = reduce(s, one("player:volume", { type: "i32_", i32_: 45 }, 1500))
  assert.equal(other.speaker.volume, 45)
  assert.deepEqual(other.speaker.echoes, echo({ type: "i32_", i32_: 40 }, 1000))
})

test("echo: speaker/read replies are checked too", () => {
  const s = speakerState({ volume: 50, echoes: echo({ type: "i32_", i32_: 40 }, 1000) })
  const t = reduce(s, { type: E.SPEAKER_READ, generation: 1, path: "player:volume", value: { type: "i32_", i32_: 40 }, at: 1500 })
  assert.equal(t.speaker.volume, 50)
})

// ------------------------------------------------------------ log lines

test("log lines: speaker host, connecting, connected", () => {
  const a = initialState()
  const b = reduce(a, { type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  assert.deepEqual(describe(a, b, { type: E.SETTINGS_READ }).map((l) => l.text).slice(-1), ["speaker kef.local"])
  const n = reduce(b, { type: E.UI_SETTINGS_CHANGED, patch: { host: "" } })
  assert.deepEqual(describe(b, n, { type: E.UI_SETTINGS_CHANGED }), [{ level: "info", text: "speaker (none)" }])
  const ev = { type: E.SPEAKER_CONNECTING, generation: 1 }
  const c = reduce(b, ev)
  assert.deepEqual(describe(b, c, ev), [
    { level: "info", text: "connection: connecting" }, { level: "info", text: "connecting to kef.local" }])
  const sub = { type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q1" }
  assert.deepEqual(describe(c, reduce(c, sub), sub), [
    { level: "info", text: "connected, event queue q1" }, { level: "info", text: "connection: connected" }])
})

test("log lines: subscribe failed and lost, then still unreachable; read failed; old replies give none", () => {
  const c = speakerState({ connection: "connecting" })
  const lost = { type: E.SPEAKER_LOST, generation: 1, reason: "HTTP 500", stage: "subscribe", text: "busy" }
  const d = reduce(c, lost)
  assert.deepEqual(describe(c, d, lost), [
    { level: "warn", text: "subscribe failed: HTTP 500 busy" },
    { level: "warn", text: "lost the speaker: HTTP 500" },
    { level: "info", text: "connection: reconnecting (HTTP 500)" }])
  const again = { type: E.SPEAKER_LOST, generation: 1, reason: "no answer", stage: "poll", text: "" }
  const e = reduce(d, again)
  assert.deepEqual(describe(d, e, again), [{ level: "info", text: "still unreachable (no answer), next try in 2 s" }])
  const rf = { type: E.SPEAKER_READ_FAILED, generation: 1, path: "player:volume", status: 0, text: "" }
  assert.deepEqual(describe(d, d, rf), [{ level: "warn", text: "read player:volume failed: no answer " }])
  const stale = Object.assign({}, lost, { generation: 0 })
  assert.deepEqual(describe(c, reduce(c, stale), stale), [])
  assert.deepEqual(describe(d, d, Object.assign({}, rf, { generation: 0 })), [])
})

// ------------------------------------------------------------ selectors

test("selectors: connected, standby, acceptsVolumeWrites, isPhysicalInput, playing", () => {
  const s = speakerState({ status: "powerOn" })
  assert.equal(sel.connected(s), true)
  assert.equal(sel.standby(s), false)
  assert.equal(sel.acceptsVolumeWrites(s), true)
  const st = speakerState({ status: "standby" })
  assert.equal(sel.standby(st), true)
  assert.equal(sel.acceptsVolumeWrites(st), false)
  const r = speakerState({ connection: "reconnecting" })
  assert.equal(sel.connected(r), false)
  assert.equal(sel.acceptsVolumeWrites(r), false)
  const usb = Model.parseNowPlaying(fixture("player-data-usb.json"))
  const air = Model.parseNowPlaying(fixture("player-data-airplay.json"))
  assert.equal(sel.isPhysicalInput(speakerState({ nowPlaying: usb })), Model.isPhysicalInput(usb))
  assert.equal(sel.isPhysicalInput(speakerState({ nowPlaying: air })), false)
  assert.equal(sel.playing(speakerState({ nowPlaying: air })), air.state === "playing")
  assert.equal(sel.playing(speakerState()), false)
})
