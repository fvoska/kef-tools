// Sender choice, transport routing, seek and the sender's mute. Today's
// behavior: Service.qml sender / holdSender / senderTrack / senderTiming /
// senderSeekable / senderPositionMs / transport / ownsMediaKeys / playback,
// playPause / next / previous / viaSender / viaRoon / viaMass, seekTo and
// toggleMute (the Roon and Music Assistant paths).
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
const { describe } = require("../../core/describe.js")
const sel = require("../../core/selectors.js")
const { transportEffect, REFRESH_WAIT_MS } = require("../../core/effects/transport.js")
const { massEffect, AFTER_SEEK_MS } = require("../../core/effects/mass.js")
const { writesEffect } = require("../../core/effects/writes.js")
const { fakePorts } = require("../helpers/ports.js")

const fixtures = path.resolve(__dirname, "../../../../macos/Tests/KefKitTests/Fixtures")
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"))
const P = Model.paths

const HOST = "192.168.1.22"
const URL = "http://ma.local:8095"
const TOKEN = "secret-token-123"

const ok = (json) => ({ ok: true, status: 200, json: json, text: json === undefined ? "" : JSON.stringify(json), dateMs: 0 })
const fail = (status, text) => ({ ok: false, status: status, json: null, text: text || "", dateMs: 0 })
const cmdOf = (req) => (req.body ? JSON.parse(req.body).command : "")

// An MA player at the speaker's address.
const maPlayer = (state, media) => ({
  player_id: "kef", type: "player", display_name: "KEF", available: true, playback_state: state,
  device_info: { identifiers: { ip_address: HOST } },
  current_media: Object.assign({ title: "MA Song", artist: "MA Artist", album: "MA Album", duration: 300,
    image_url: "http://ma.local:8095/imageproxy?path=x", elapsed_time: 60, elapsed_time_last_updated: 1 }, media)
})
const maQueue = (state) => ({ queue_id: "q-kef", state: state, current_item: { name: "MA Song" } })
const zone = (state, extra) => Object.assign({
  id: "z1", name: "LSX II", state: state, title: "Roon Song", artist: "Roon Artist", album: "Roon Album",
  length: 200, position: 30, seek: true
}, extra)

// The speaker's player data: AirPlay (no controls) by default.
function playerData(o) {
  const np = fixture(o.fixture || "player-data-airplay.json")
  np[0].state = o.state || "playing"
  if (o.title !== undefined) np[0].trackRoles.title = o.title
  if (np[0].trackRoles.mediaData && np[0].trackRoles.mediaData.metaData) {
    if (o.artist !== undefined) np[0].trackRoles.mediaData.metaData.artist = o.artist
    if (o.album !== undefined) np[0].trackRoles.mediaData.metaData.album = o.album
  }
  return np
}

// A store with the transport, Music Assistant and writes effects. Roon has
// no effect here: its lines and results are dispatched by the test.
function setup(o) {
  o = o || {}
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = 0
  const ports = fakePorts({ now: () => scheduler.now() })
  const seen = []
  // Every event, and the log lines as the log effect writes them (describe, then log/line).
  const logged = []
  const record = (event$, state$) => {
    let prev = null
    return state$.pipe(
      Rx.take(1),
      Rx.mergeMap((first) => { prev = first; return event$.pipe(Rx.withLatestFrom(state$)) }),
      Rx.tap(([e, next]) => {
        seen.push(e)
        describe(prev, next, e).forEach((l) => logged.push(l.level + " " + l.text))
        if (e.type === E.LOG_LINE) logged.push(e.level + " " + e.text)
        prev = next
      }),
      Rx.ignoreElements())
  }
  const store = createStore(ports, { scheduler: scheduler, effects: [record, transportEffect, massEffect, writesEffect] })
  const dispatch = (e) => store.dispatch(e)
  const state = () => store.getState()
  const http = () => ports.callsTo("http").map((c) => c.args[0])
  const answerHttp = (command, value) => ports.answer("http", (req) => cmdOf(req) === command, value)
  const setData = () => http().filter((r) => r.url.indexOf("/api/setData") >= 0).map((r) => JSON.parse(r.body))
  const roonLines = () => ports.callsTo("roon.write").map((c) => JSON.parse(c.args[0]))
  const roonResult = (ok, status) => dispatch({ type: E.ROON_RESULT, id: roonLines()[roonLines().length - 1].id, ok: ok, status: status })
  // Our own log/line events; log() also has the lines describe gives.
  const lines = () => seen.filter((e) => e.type === E.LOG_LINE).map((e) => e.level + " " + e.text)
  const log = () => logged.slice()
  const types = () => seen.map((e) => e.type)
  // Runs the virtual clock `ms` on (the clock ends at that time).
  let clock = 0
  const advance = (ms) => {
    clock += ms
    scheduler.schedule(() => {}, clock - scheduler.now())
    scheduler.maxFrames = clock
    scheduler.flush()
  }
  const poll = (items) => dispatch({ type: E.SPEAKER_POLLED, generation: 1, at: scheduler.now(), items: items })
  const plays = (np) => poll([{ path: P.playerData, value: playerData(np || {}) }])
  const roonZones = (zones) => dispatch({ type: E.ROON_LINE, event: { event: "zones", zones: zones }, at: scheduler.now() })
  const t = { scheduler, ports, store, dispatch, state, http, answerHttp, setData, roonLines, roonResult, lines, log, logged, types, seen, advance, poll, plays, roonZones }

  const settings = { host: HOST }
  if (o.mass) settings.musicAssistant = { url: URL, player: "" }
  if (o.roon) settings.roon = { enabled: true }
  dispatch({ type: E.SETTINGS_READ, text: JSON.stringify(settings) })
  dispatch({ type: E.SPEAKER_CONNECTING, generation: 1 })
  dispatch({ type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q1" })
  poll([
    { path: P.deviceName, value: { type: "string_", string_: "LSX II" } },
    { path: P.physicalSource, value: { type: "kefPhysicalSource", kefPhysicalSource: o.source || "wifi" } }
  ])
  if (o.roon) {
    // The helper runs (the roon effect would have said roon/starting).
    dispatch({ type: E.ROON_STARTING })
    dispatch({ type: E.ROON_LINE, event: { event: "registered", core: { name: "Core" } }, at: 0 })
    roonZones([o.zone || zone("playing")])
  }
  if (o.mass) {
    ports.answer("run", (argv) => argv[1] === "lookup", { code: 0, stdout: TOKEN + "\n" })
    answerHttp("players/all", ok([o.maPlayer || maPlayer("playing")]))
    answerHttp("player_queues/get_active_queue", o.maQueue === null ? fail(404) : ok(o.maQueue || maQueue("playing")))
  }
  if (o.np !== null) plays(o.np || {})
  seen.length = 0
  logged.length = 0
  return t
}

// A full state with these parts, through the reducer only (for selectors).
function stateWith(o) {
  let s = initialState()
  const r = (e) => { s = reduce(s, e) }
  const settings = { host: HOST }
  if (o.mass) settings.musicAssistant = { url: URL, player: "" }
  if (o.roon) settings.roon = { enabled: true }
  r({ type: E.SETTINGS_READ, text: JSON.stringify(settings) })
  r({ type: E.SPEAKER_CONNECTING, generation: 1 })
  r({ type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q1" })
  r({ type: E.SPEAKER_POLLED, generation: 1, at: 0, items: [
    { path: P.deviceName, value: { type: "string_", string_: "LSX II" } },
    { path: P.physicalSource, value: { type: "kefPhysicalSource", kefPhysicalSource: o.source || "wifi" } },
    { path: P.playerData, value: playerData(o.np || {}) }] })
  if (o.roon) {
    r({ type: E.ROON_STARTING })
    r({ type: E.ROON_LINE, event: { event: "registered", core: { name: "Core" } }, at: 0 })
    r({ type: E.ROON_LINE, event: { event: "zones", zones: [o.zone || zone("playing")] }, at: o.roonAt || 0 })
  }
  if (o.mass) {
    r({ type: E.MASS_TOKEN_LOADED, token: TOKEN })
    r({ type: E.MASS_FOUND, players: [o.maPlayer || maPlayer("playing")], player: Model.massPickPlayer([o.maPlayer || maPlayer("playing")], HOST, ""),
      queue: o.maQueue === null ? null : Model.massQueue(o.maQueue || maQueue("playing")), serverMs: NaN, at: 0, check: false })
  }
  if (o.held) r({ type: E.SENDER_HELD, sender: o.held })
  if (o.cliamp) r({ type: E.CLIAMP_CHANGED, snapshot: Object.assign({ present: true, state: "playing", title: "Cliamp Song" }, o.cliamp) })
  return s
}

// ------------------------------------------------------------ the sender (selectors)

test("initial sender slice; sender/held keeps only roon, mass or nothing", () => {
  assert.deepEqual(initialState().sender, { held: "" })
  const s = reduce(initialState(), { type: E.SENDER_HELD, sender: "mass" })
  assert.equal(s.sender.held, "mass")
  assert.equal(reduce(s, { type: E.SENDER_HELD, sender: "mass" }), s)
  assert.equal(reduce(s, { type: E.SENDER_HELD, sender: "evil" }).sender.held, "")
})

test("sender: while the speaker plays, the sender that plays too", () => {
  // MA plays, Roon's zone is paused.
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, zone: zone("paused") })), "mass")
  // Roon plays, MA is idle.
  assert.equal(sel.sender(stateWith({ mass: true, maQueue: maQueue("idle"), roon: true })), "roon")
  // Only one of them is set up.
  assert.equal(sel.sender(stateWith({ roon: true })), "roon")
  assert.equal(sel.sender(stateWith({ mass: true })), "mass")
  assert.equal(sel.sender(stateWith({})), "")
})

test("sender: both play; the title settles it, else the one held", () => {
  const np = { title: "MA Song" }
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, np: np, held: "roon" })), "mass")
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, np: { title: "Roon Song" }, held: "mass" })), "roon")
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, np: { title: "Other" }, held: "mass" })), "mass")
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, np: { title: "Other" }, held: "roon" })), "roon")
})

test("sender: AirPlay from something else, and streams no sender feeds", () => {
  // The speaker plays, no sender does.
  assert.equal(sel.sender(stateWith({ mass: true, maQueue: maQueue("paused"), roon: true, zone: zone("paused"), held: "roon" })), "")
  // USB, and Cast (it passes the speaker's controls on itself).
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, source: "usb", np: { fixture: "player-data-usb.json" } })), "")
  assert.equal(sel.sender(stateWith({ mass: true, roon: true, np: { fixture: "player-data-googlecast.json" } })), "")
})

test("sender: resumed with a placeholder title, or paused/stopped: the held sender stays", () => {
  const idle = { mass: true, maQueue: maQueue("idle"), roon: true, zone: zone("paused"), held: "mass" }
  assert.equal(sel.sender(stateWith(Object.assign({ np: { title: "" } }, idle))), "mass")
  assert.equal(sel.sender(stateWith(Object.assign({ np: { title: "cliairplay", artist: "", album: "" } }, idle))), "mass")
  assert.equal(sel.sender(stateWith(Object.assign({ np: { title: "Song", artist: "Phone", album: "" } }, idle))), "")
  assert.equal(sel.sender(stateWith(Object.assign({ np: { state: "stopped", title: "" } }, idle))), "mass")
  assert.equal(sel.sender(stateWith(Object.assign({ np: { state: "paused" } }, idle, { zone: zone("playing") }))), "mass")
  assert.equal(sel.sender(stateWith(Object.assign({}, idle, { np: { state: "stopped", title: "" }, held: "" }))), "")
  // MA no longer set up: the held "mass" does not count.
  assert.equal(sel.sender(stateWith({ roon: true, zone: zone("paused"), held: "mass", np: { state: "stopped", title: "" } })), "")
})

test("senderTrack: the sender's track while the speaker has only a placeholder", () => {
  const placeholder = { title: "cliairplay", artist: "", album: "" }
  const s = stateWith({ mass: true, np: placeholder })
  assert.deepEqual(sel.senderTrack(s), { title: "MA Song", artist: "MA Artist", album: "MA Album",
    coverUrl: "http://ma.local:8095/imageproxy?path=x", durationMs: 300000 })
  const r = stateWith({ roon: true, np: placeholder })
  assert.deepEqual(sel.senderTrack(r), { title: "Roon Song", artist: "Roon Artist", album: "Roon Album", coverUrl: "", durationMs: 200000 })
  // Real metadata of its own: none shown, but the track is still known for timing.
  const real = stateWith({ mass: true, np: { title: "MA Song" } })
  assert.equal(sel.senderTrack(real), null)
  assert.equal(sel.senderTrackAny(real).title, "MA Song")
  // No sender.
  assert.equal(sel.senderTrack(stateWith({ np: placeholder })), null)
  // A cover that is no web image is dropped; with no title there is no track.
  const bad = stateWith({ mass: true, np: placeholder, maPlayer: maPlayer("playing", { title: "", image_url: "javascript:x" }) })
  assert.equal(sel.senderTrack(bad), null)
})

test("senderTiming, senderSeekable and senderPositionMs", () => {
  // The speaker's title is MA's: the bar follows MA.
  const ma = stateWith({ mass: true, np: { title: "ma song" } })
  assert.equal(sel.senderTiming(ma), true)
  assert.equal(sel.senderSeekable(ma), true)
  // Another title: the speaker's own timing.
  const other = stateWith({ mass: true, np: { title: "Other" } })
  assert.equal(sel.senderTiming(other), false)
  assert.equal(sel.senderSeekable(other), false)
  // MA idle: no stream to seek (the held sender over a pause).
  const idle = stateWith({ mass: true, maQueue: maQueue("idle"), held: "mass", np: { state: "paused", title: "MA Song" } })
  assert.equal(sel.sender(idle), "mass")
  assert.equal(sel.senderTiming(idle), true)
  assert.equal(sel.senderSeekable(idle), false)
  // Roon says per zone.
  assert.equal(sel.senderSeekable(stateWith({ roon: true, np: { title: "Roon Song" } })), true)
  assert.equal(sel.senderSeekable(stateWith({ roon: true, zone: zone("playing", { seek: false }), np: { title: "Roon Song" } })), false)
  // Roon's position runs on from when it was heard (the slice's position, not the zone's).
  const r = stateWith({ roon: true, np: { title: "Roon Song" }, roonAt: 7000 })
  assert.equal(sel.senderPositionMs(r, 9500), 32500)
  const moved = reduce(r, { type: E.ROON_POSITION_SET, sec: 100, at: 9000 })
  assert.equal(sel.senderPositionMs(moved, 9500), 100500)
  assert.equal(sel.senderPositionMs(stateWith({}), 9500), -1)
  // MA's after mass/positionSet.
  const m = reduce(ma, { type: E.MASS_POSITION_SET, ms: 42000, at: 5000 })
  assert.equal(sel.senderPositionMs(m, 6000), 43000)
  // No player: positionSet changes nothing.
  const none = stateWith({})
  assert.equal(reduce(none, { type: E.MASS_POSITION_SET, ms: 1, at: 1 }), none)
})

test("transport: a sender set up takes all buttons over a network source without controls", () => {
  const all = { previous: true, next: true, playPause: true, hint: "" }
  assert.deepEqual(sel.transport(stateWith({ mass: true })), all)
  assert.deepEqual(sel.transport(stateWith({ roon: true, np: { state: "paused" } })), all)
  // Bare AirPlay: only pause, and resume at the source.
  assert.deepEqual(sel.transport(stateWith({ np: { state: "paused" } })),
    { previous: false, next: false, playPause: false, hint: "transport.airplayPaused" })
  // Cast reports its own controls.
  const cast = stateWith({ mass: true, np: { fixture: "player-data-googlecast.json" } })
  assert.deepEqual(sel.transport(cast), Model.transport(cast.speaker.nowPlaying))
})

test("ownsMediaKeys: cliamp, a network source or the speaker's own controls; not a wired input", () => {
  assert.equal(sel.ownsMediaKeys(stateWith({})), true)
  assert.equal(sel.ownsMediaKeys(stateWith({ source: "usb", np: { fixture: "player-data-usb.json" } })), false)
  assert.equal(sel.ownsMediaKeys(stateWith({ source: "usb", np: { fixture: "player-data-usb.json" }, cliamp: {} })), true)
  const idle = reduce(stateWith({}), { type: E.SPEAKER_IDLE, generation: 2 })
  assert.equal(sel.ownsMediaKeys(idle), false)
})

test("playback: cliamp, the sender's track, or the speaker's own", () => {
  const c = sel.playback(stateWith({ source: "usb", np: { fixture: "player-data-usb.json" },
    cliamp: { artist: "CA", album: "CB", artUrl: "file:///tmp/a.png", lengthMs: 200000, canNext: true, canToggle: true, canSeek: true } }))
  assert.deepEqual(c, {
    origin: "cliamp", title: "Cliamp Song", artist: "CA", album: "CB", coverUrl: "file:///tmp/a.png", durationMs: 200000,
    playing: true, transport: { previous: false, next: true, playPause: true, hint: "" }, canSeek: true
  })
  // No length: no seek.
  assert.equal(sel.playback(stateWith({ source: "usb", np: { fixture: "player-data-usb.json" }, cliamp: { canSeek: true } })).canSeek, false)

  const all = { previous: true, next: true, playPause: true, hint: "" }
  const fromMa = sel.playback(stateWith({ mass: true, np: { title: "cliairplay", artist: "", album: "" } }))
  assert.deepEqual(fromMa, {
    origin: "kef", fromSender: true, title: "MA Song", artist: "MA Artist", album: "MA Album",
    coverUrl: "http://ma.local:8095/imageproxy?path=x", durationMs: 300000,
    positionFromSender: true, playing: true, transport: all, canSeek: true
  })

  const own = stateWith({ mass: true, np: { title: "MA Song" } })
  const np = own.speaker.nowPlaying
  assert.deepEqual(sel.playback(own), {
    origin: "kef", title: "MA Song", artist: np.artist, album: np.album, coverUrl: np.coverUrl, durationMs: 300000,
    positionFromSender: true, playing: true, transport: all, canSeek: true
  })
  const bare = stateWith({})
  assert.deepEqual(sel.playback(bare), {
    origin: "kef", title: "Dr. Music", artist: "Blue Öyster Cult", album: "Extraterrestrial Live",
    coverUrl: bare.speaker.nowPlaying.coverUrl, durationMs: 219000,
    positionFromSender: false, playing: true, transport: Model.transport(bare.speaker.nowPlaying), canSeek: false
  })
})

test("muteHeldBySource and muteRoute follow the sender", () => {
  const muted = (s) => reduce(s, { type: E.SPEAKER_POLLED, generation: 1, at: 0, items: [{ path: P.mute, value: { type: "bool_", bool_: true } }] })
  // Bare AirPlay holds the mute.
  assert.equal(sel.muteHeldBySource(muted(stateWith({}))), true)
  assert.equal(sel.muteRoute(muted(stateWith({}))), "none")
  // Roon or MA feed it: the mute goes to them.
  assert.equal(sel.muteHeldBySource(muted(stateWith({ mass: true }))), false)
  assert.equal(sel.muteRoute(muted(stateWith({ mass: true }))), "mass")
  assert.equal(sel.muteRoute(stateWith({ roon: true })), "roon")
  assert.equal(sel.muteRoute(stateWith({})), "speaker")
  assert.equal(sel.muteRoute(stateWith({ mass: true, roon: true, source: "usb", np: { fixture: "player-data-usb.json" } })), "speaker")
})

// ------------------------------------------------------------ sender/held

test("the sender is held through a pause: MA plays, pauses, then reports idle", () => {
  const t = setup({ mass: true })
  assert.equal(t.state().sender.held, "mass")
  t.plays({ state: "paused" })
  assert.equal(sel.sender(t.state()), "mass")
  // MA's next poll: its AirPlay player and queue say idle.
  t.dispatch({ type: E.MASS_FOUND, players: [maPlayer("idle")], player: Model.massPickPlayer([maPlayer("idle")], HOST, ""),
    queue: Model.massQueue(maQueue("idle")), serverMs: NaN, at: 0, check: false })
  assert.equal(t.state().mass.player.state, "idle")
  assert.equal(sel.sender(t.state()), "mass")
  assert.equal(t.state().sender.held, "mass")
})

test("sender/held only while the speaker plays; the log names the sender", () => {
  const t = setup({ roon: true, np: { state: "paused" } })
  assert.equal(t.state().sender.held, "")
  assert.equal(sel.sender(t.state()), "")
  t.plays({ state: "playing" })
  assert.equal(t.state().sender.held, "roon")
  assert.deepEqual(t.seen.filter((e) => e.type === E.SENDER_HELD), [{ type: E.SENDER_HELD, sender: "roon" }])
  assert.ok(t.log().includes("info sender: roon"))
  // The speaker stops, then the zone: the sender stays.
  t.plays({ state: "stopped", title: "" })
  t.roonZones([zone("stopped")])
  assert.equal(sel.sender(t.state()), "roon")
  assert.equal(t.state().sender.held, "roon")
  // Over USB there is none.
  t.poll([{ path: P.physicalSource, value: { type: "kefPhysicalSource", kefPhysicalSource: "usb" } }])
  assert.equal(sel.sender(t.state()), "")
  assert.ok(t.log().includes("info sender: (none)"))
})

test("describe: sender line only on a change, and not for a partial state", () => {
  const a = stateWith({})
  const b = stateWith({ roon: true })
  assert.deepEqual(describe(a, b, { type: "x" }).filter((l) => l.text.indexOf("sender:") === 0), [{ level: "info", text: "sender: roon" }])
  assert.deepEqual(describe(b, b, { type: "x" }).filter((l) => l.text.indexOf("sender:") === 0), [])
  assert.deepEqual(describe({ speaker: b.speaker }, b, { type: "x" }).filter((l) => l.text.indexOf("sender:") === 0), [])
})

// ------------------------------------------------------------ transport: cliamp

function cliampSnapshot(extra) {
  return { type: E.CLIAMP_CHANGED, snapshot: Object.assign({ present: true, state: "playing", title: "Cliamp Song", lengthMs: 200000 }, extra) }
}

test("cliamp first: its command when its flag is true, and a log line either way", () => {
  const t = setup({ source: "usb", np: { fixture: "player-data-usb.json" }, mass: false })
  t.dispatch(cliampSnapshot({ canToggle: true, canNext: false, canPrevious: true }))
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.dispatch({ type: E.UI_NEXT })
  t.dispatch({ type: E.UI_PREVIOUS })
  assert.deepEqual(t.ports.callsTo("cliamp.command").map((c) => c.args), [["togglePlaying"], ["previous"]])
  assert.deepEqual(t.lines(), ["info play/pause -> cliamp", "info next -> cliamp", "info previous -> cliamp"])
  assert.deepEqual(t.setData(), [])
})

test("cliamp beats a sender: no Music Assistant refresh, no Roon command", () => {
  const t = setup({ roon: true, mass: true, source: "usb", np: { fixture: "player-data-usb.json" } })
  t.dispatch(cliampSnapshot({ canNext: true }))
  const before = t.http().length
  t.dispatch({ type: E.UI_NEXT })
  assert.deepEqual(t.ports.callsTo("cliamp.command").map((c) => c.args), [["next"]])
  assert.equal(t.http().length, before)
  assert.deepEqual(t.roonLines(), [])
  assert.ok(!t.types().includes(E.MASS_REFRESH_WANTED))
})

// ------------------------------------------------------------ transport: speaker

test("no sender takes the stream: the speaker's own transport", () => {
  // Cast reports controls: pause goes to the speaker, which passes it on.
  const t = setup({ roon: true, np: { fixture: "player-data-googlecast.json" } })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  assert.deepEqual(t.setData(), [{ path: P.playerControl, roles: "activate", value: { control: "pause" } }])
  assert.deepEqual(t.roonLines(), [])
  assert.equal(t.lines()[0], "info play/pause -> speaker (pause)")
})

test("bare AirPlay: play/pause is stop; next is not available", () => {
  const t = setup({})
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.dispatch({ type: E.UI_NEXT })
  t.dispatch({ type: E.UI_PREVIOUS })
  assert.deepEqual(t.setData(), [{ path: P.playerControl, roles: "activate", value: { control: "stop" } }])
  const l = t.lines()
  // AirPlay without controls could be a sender's: the route is logged.
  assert.deepEqual(l, [
    "info play_pause: Roon -, Music Assistant - -> speaker", "info play/pause -> speaker (stop)",
    "info next: Roon -, Music Assistant - -> speaker", "info next -> speaker (not available)",
    "info previous: Roon -, Music Assistant - -> speaker", "info previous -> speaker (not available)"
  ])
})

test("paused bare AirPlay: play/pause is not available", () => {
  const t = setup({ np: { state: "paused" } })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  assert.deepEqual(t.setData(), [])
  assert.deepEqual(t.lines(), ["info play_pause: Roon -, Music Assistant - -> speaker", "info play/pause -> speaker (not available)"])
})

// ------------------------------------------------------------ transport: Roon

test("Roon feeds the speaker: control to its zone, the answer logged", () => {
  const t = setup({ roon: true })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  const sent = t.roonLines()
  assert.equal(sent.length, 1)
  assert.deepEqual(Object.assign({}, sent[0], { id: 0 }), { cmd: "control", zone: "z1", control: "playpause", id: 0 })
  t.roonResult(true, "ok")
  assert.deepEqual(t.lines(), [
    "info play_pause: Roon playing, Music Assistant - -> roon",
    "info play_pause -> Roon (LSX II, playing)",
    "info   -> ok"
  ])
  assert.deepEqual(t.setData(), [])
  assert.deepEqual(t.http().filter((r) => cmdOf(r) !== ""), [])
})

test("Roon fails: an error line, then the speaker", () => {
  const t = setup({ roon: true })
  t.dispatch({ type: E.UI_NEXT })
  t.roonResult(false, "zone gone")
  const l = t.lines()
  assert.ok(l.includes("error Roon next failed: zone gone"))
  assert.equal(l[l.length - 1], "info next -> speaker (not available)")
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.roonResult(false, "x")
  assert.deepEqual(t.setData(), [{ path: P.playerControl, roles: "activate", value: { control: "stop" } }])
})

test("Roon never answers: after 4000 ms the speaker", () => {
  const t = setup({ roon: true })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.advance(3999)
  assert.deepEqual(t.setData(), [])
  t.advance(1)
  assert.ok(t.lines().includes("error Roon play_pause failed: no answer"))
  assert.deepEqual(t.setData(), [{ path: P.playerControl, roles: "activate", value: { control: "stop" } }])
})

// ------------------------------------------------------------ transport: Music Assistant

test("Music Assistant: fresh state first (no checking status), then its queue", () => {
  const t = setup({ mass: true })
  const before = t.http().length
  t.dispatch({ type: E.UI_NEXT })
  assert.ok(t.types().includes(E.MASS_REFRESH_WANTED))
  assert.ok(!t.types().includes(E.MASS_CHECKING))
  assert.equal(t.state().mass.status, "ok")
  // Asked again; nothing routed yet.
  assert.deepEqual(t.http().slice(before).map(cmdOf), ["players/all"])
  t.answerHttp("players/all", ok([maPlayer("playing")]))
  assert.deepEqual(t.http().slice(before).map(cmdOf), ["players/all", "player_queues/get_active_queue"])
  t.answerHttp("player_queues/get_active_queue", ok(maQueue("playing")))
  const req = t.http()[t.http().length - 1]
  assert.equal(req.url, URL + "/api")
  assert.deepEqual(JSON.parse(req.body), { command: "player_queues/next", args: { queue_id: "q-kef" } })
  t.answerHttp("player_queues/next", ok(undefined))
  assert.deepEqual(t.lines(), [
    "info next: Roon -, Music Assistant playing -> mass",
    "info next -> Music Assistant (KEF, playing, queue)",
    "info   -> HTTP 200"
  ])
})

test("Music Assistant: the route uses the fresh state (paused after the refresh)", () => {
  const t = setup({ mass: true })
  // Paused at the speaker: the held sender is MA's.
  t.plays({ state: "paused" })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.answerHttp("players/all", ok([maPlayer("paused")]))
  t.answerHttp("player_queues/get_active_queue", ok(maQueue("paused")))
  assert.ok(t.lines().includes("info play_pause -> Music Assistant (KEF, paused, queue)"))
  assert.deepEqual(JSON.parse(t.http()[t.http().length - 1].body), { command: "player_queues/play_pause", args: { queue_id: "q-kef" } })
})

test("Music Assistant: a player without a queue gets players/cmd/<command>", () => {
  const t = setup({ mass: true, maQueue: null })
  t.dispatch({ type: E.UI_PREVIOUS })
  t.answerHttp("players/all", ok([maPlayer("playing")]))
  t.answerHttp("player_queues/get_active_queue", fail(404))
  assert.deepEqual(JSON.parse(t.http()[t.http().length - 1].body), { command: "players/cmd/previous", args: { player_id: "kef" } })
  assert.ok(t.lines().includes("info previous -> Music Assistant (KEF, playing, player)"))
})

test("Music Assistant: the refresh fails, MA is gone: the speaker", () => {
  const t = setup({ mass: true })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.answerHttp("players/all", fail(0))
  assert.equal(t.state().mass.status, "unreachable")
  const l = t.lines()
  assert.ok(l.includes("info play_pause: Roon -, Music Assistant unreachable -> speaker"))
  assert.deepEqual(t.setData(), [{ path: P.playerControl, roles: "activate", value: { control: "stop" } }])
})

test("Music Assistant: no answer to the refresh in 5000 ms: route with the state there is", () => {
  const t = setup({ mass: true })
  t.dispatch({ type: E.UI_NEXT })
  t.advance(REFRESH_WAIT_MS - 1)
  assert.equal(t.http().filter((r) => cmdOf(r) === "player_queues/next").length, 0)
  t.advance(1)
  assert.equal(t.http().filter((r) => cmdOf(r) === "player_queues/next").length, 1)
})

test("Music Assistant: the command fails: an error line, then the speaker", () => {
  const t = setup({ mass: true })
  t.dispatch({ type: E.UI_PLAY_PAUSE })
  t.answerHttp("players/all", ok([maPlayer("playing")]))
  t.answerHttp("player_queues/get_active_queue", ok(maQueue("playing")))
  t.answerHttp("player_queues/play_pause", fail(500, "boom"))
  const l = t.lines()
  assert.ok(l.includes("error Music Assistant play_pause failed: HTTP 500 boom"))
  assert.equal(l[l.length - 1], "info play/pause -> speaker (stop)")
  assert.deepEqual(t.setData(), [{ path: P.playerControl, roles: "activate", value: { control: "stop" } }])
})

test("Roon and Music Assistant both set up: the playing one gets it, not a paused zone", () => {
  const t = setup({ mass: true, roon: true, zone: zone("paused") })
  t.dispatch({ type: E.UI_NEXT })
  t.answerHttp("players/all", ok([maPlayer("playing")]))
  t.answerHttp("player_queues/get_active_queue", ok(maQueue("playing")))
  assert.deepEqual(t.roonLines(), [])
  assert.ok(t.lines().includes("info next: Roon paused, Music Assistant playing -> mass"))
})

// ------------------------------------------------------------ seek

test("seek: not when the card cannot seek", () => {
  const t = setup({})
  t.dispatch({ type: E.UI_SEEK, ms: 1000 })
  assert.deepEqual(t.seen.filter((e) => e.type !== E.UI_SEEK), [])
})

test("seek to cliamp: setPosition in seconds, clamped to the track", () => {
  const t = setup({ source: "usb", np: { fixture: "player-data-usb.json" } })
  t.dispatch(cliampSnapshot({ canSeek: true, lengthMs: 200000 }))
  t.dispatch({ type: E.UI_SEEK, ms: 12500 })
  t.dispatch({ type: E.UI_SEEK, ms: 999999 })
  t.dispatch({ type: E.UI_SEEK, ms: -5 })
  assert.deepEqual(t.ports.callsTo("cliamp.command").map((c) => c.args), [["setPosition", 12.5], ["setPosition", 200], ["setPosition", 0]])
})

test("seek to Roon: the position shows at once, then the seek command", () => {
  const t = setup({ roon: true, np: { title: "Roon Song" } })
  t.advance(1234)
  t.dispatch({ type: E.UI_SEEK, ms: 61400 })
  assert.deepEqual(t.state().roon.position, { sec: 61, at: 1234 })
  const sent = t.roonLines()
  assert.deepEqual(Object.assign({}, sent[0], { id: 0 }), { cmd: "seek", zone: "z1", seconds: 61, id: 0 })
  t.roonResult(false, "not seekable")
  assert.deepEqual(t.lines(), ["info seek 61 s -> Roon (LSX II)", "error Roon seek failed: not seekable"])
  // Past the end: the track's length.
  t.dispatch({ type: E.UI_SEEK, ms: 10000000 })
  assert.equal(t.roonLines()[1].seconds, 200)
})

test("seek to Music Assistant: the position at once, players/cmd/seek, MA asked again 2500 ms later", () => {
  const t = setup({ mass: true, np: { title: "MA Song" } })
  t.advance(500)
  t.dispatch({ type: E.UI_SEEK, ms: 90600 })
  assert.equal(t.state().mass.player.elapsedMs, 90600)
  assert.equal(t.state().mass.player.elapsedAt, 500)
  const req = t.http()[t.http().length - 1]
  assert.deepEqual(JSON.parse(req.body), { command: "players/cmd/seek", args: { player_id: "kef", position: 91 } })
  assert.ok(!t.types().includes(E.MASS_SEEK_SENT))
  t.answerHttp("players/cmd/seek", fail(0))
  assert.ok(t.types().includes(E.MASS_SEEK_SENT))
  assert.deepEqual(t.lines(), ["info seek 91 s -> Music Assistant (KEF)", "error Music Assistant seek failed: no answer "])
  const n = t.http().filter((r) => cmdOf(r) === "players/all").length
  t.advance(AFTER_SEEK_MS - 1)
  assert.equal(t.http().filter((r) => cmdOf(r) === "players/all").length, n)
  t.advance(1)
  assert.equal(t.http().filter((r) => cmdOf(r) === "players/all").length, n + 1)
})

// ------------------------------------------------------------ mute

test("mute to Roon: shown at once, kept on success; the speaker gets no write", () => {
  const t = setup({ roon: true })
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  assert.equal(t.state().speaker.muted, true)
  assert.deepEqual(Object.assign({}, t.roonLines()[0], { id: 0 }), { cmd: "mute", zone: "z1", muted: true, id: 0 })
  t.roonResult(true, "ok")
  assert.equal(t.state().speaker.muted, true)
  assert.deepEqual(t.setData(), [])
  assert.deepEqual(t.log(), ["info mute -> Roon (LSX II)", "info mute: on"])
})

test("mute to Roon fails: the old mute again, and an error line", () => {
  const t = setup({ roon: true })
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  t.roonResult(false, "no zone")
  assert.equal(t.state().speaker.muted, false)
  assert.ok(t.lines().includes("error Roon mute failed: no zone"))
})

test("unmute to Music Assistant: volume_mute, shown at once, with the OSD for the hotkey", () => {
  const t = setup({ mass: true })
  t.poll([{ path: P.mute, value: { type: "bool_", bool_: true } }])
  t.logged.length = 0
  t.dispatch({ type: E.UI_MUTE_TOGGLE, osd: true })
  assert.equal(t.state().speaker.muted, false)
  const req = t.http()[t.http().length - 1]
  assert.deepEqual(JSON.parse(req.body), { command: "players/cmd/volume_mute", args: { player_id: "kef", muted: false } })
  // The OSD shows the new mute.
  const osd = t.ports.callsTo("osd").map((c) => c.args[0])
  assert.equal(osd.length, 1)
  assert.equal(osd[0].icon, "")
  t.answerHttp("players/cmd/volume_mute", fail(401, "nope"))
  assert.equal(t.state().speaker.muted, true)
  assert.deepEqual(t.log(), [
    "info unmute -> Music Assistant (KEF)", "info mute: off",
    "error Music Assistant mute failed: HTTP 401 nope", "info mute: on"
  ])
  assert.deepEqual(t.setData(), [])
})

test("mute with no sender: the speaker's own path, not this one", () => {
  const t = setup({})
  t.dispatch({ type: E.UI_MUTE_TOGGLE })
  assert.deepEqual(t.setData(), [{ path: P.mute, roles: "value", value: Model.boolEnvelope(true) }])
  assert.ok(!t.types().includes(E.SENDER_MUTE_SENT))
})
