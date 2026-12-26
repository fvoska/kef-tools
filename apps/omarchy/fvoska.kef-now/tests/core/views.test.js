// The views: what the bar, the card, the Settings window and the IPC status
// read. Both surfaces that show the cover read it from the one cover state.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Model = require("../../Model.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const sel = require("../../core/selectors.js")
const { fakePorts } = require("../helpers/ports.js")

const fixtures = path.resolve(__dirname, "../../../../macos/Tests/KefKitTests/Fixtures")
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"))
const P = Model.paths

const HOST = "192.168.1.22"
const MA_URL = "http://ma.local:8095"
const TOKEN = "secret-token-123"
const COVER = "http://192.168.1.22:80/file/stream//tmp/temp_data_airPlayAlbum_47220d4e0f598406784c3bab6833e01e"
const FILE = "file:///tmp/cache/kef-now/covers/abc.img"

const maPlayer = (state) => ({
  player_id: "kef", type: "player", display_name: "KEF", available: true, playback_state: state,
  device_info: { identifiers: { ip_address: HOST } },
  current_media: { title: "Dr. Music", artist: "MA Artist", album: "MA Album", duration: 300,
    image_url: "http://ma.local:8095/imageproxy?path=x", elapsed_time: 60, elapsed_time_last_updated: 1 }
})
const maQueue = (state) => ({ queue_id: "q-kef", state: state, current_item: { name: "MA Song" } })
const zone = (id, state, extra) => Object.assign({
  id: id, name: id === "z1" ? "LSX II" : "Kitchen", state: state, title: "Dr. Music", artist: "Roon Artist",
  album: "Roon Album", length: 200, position: 30, seek: true
}, extra)

const poll = (items, at) => ({ type: E.SPEAKER_POLLED, generation: 1, at: at || 0, items: items })
const playerData = (state) => {
  const np = fixture("player-data-airplay.json")
  np[0].state = state || "playing"
  return { path: P.playerData, value: np }
}
const standbyItem = { path: P.speakerStatus, value: { type: "kefSpeakerStatus", kefSpeakerStatus: "standby" } }

// The events that give a connected speaker playing the AirPlay fixture.
function airplayEvents(o) {
  o = o || {}
  const settings = Object.assign({ host: HOST }, o.settings)
  if (o.mass) settings.musicAssistant = { url: MA_URL, player: "" }
  if (o.roon) settings.roon = { enabled: true }
  const events = [
    { type: E.SETTINGS_READ, text: JSON.stringify(settings) },
    { type: E.SPEAKER_CONNECTING, generation: 1 },
    { type: E.SPEAKER_SUBSCRIBED, generation: 1, queueId: "q1" },
    poll([
      { path: P.deviceName, value: { type: "string_", string_: "LSX II" } },
      { path: P.physicalSource, value: { type: "kefPhysicalSource", kefPhysicalSource: "wifi" } },
      { path: P.volume, value: { type: "i32_", i32_: 35 } },
      { path: P.playTime, value: { type: "i64_", i64_: 42000 } },
      playerData(o.state)
    ], 1000)
  ]
  if (o.roon) {
    events.push({ type: E.ROON_STARTING })
    events.push({ type: E.ROON_LINE, event: { event: "registered", core: { name: "Core" } }, at: 0 })
    events.push({ type: E.ROON_LINE, event: { event: "zones", zones: o.zones || [zone("z1", "playing")] }, at: 5000 })
  }
  if (o.mass) {
    events.push({ type: E.MASS_TOKEN_LOADED, token: TOKEN })
    events.push(massFound())
  }
  return events
}
function massFound() {
  const players = [maPlayer("playing")]
  return { type: E.MASS_FOUND, players: players, player: Model.massPickPlayer(players, HOST, ""),
    queue: Model.massQueue(maQueue("playing")), serverMs: NaN, at: 0, check: false }
}
const run = (events, s) => events.reduce(reduce, s || initialState())
const airplay = (o) => run(airplayEvents(o))

// The cover effect's events for the wanted cover.
const loading = (s) => run([{ type: E.COVER_LOADING, url: sel.wantedCoverUrl(s) }], s)
const loaded = (s) => run([{ type: E.COVER_LOADED, url: sel.wantedCoverUrl(s), file: FILE }], loading(s))
const failed = (s) => run([1, 2, 3, 4].map((n) => ({ type: E.COVER_FAILED, url: sel.wantedCoverUrl(s), attempt: n })), loading(s))

// ------------------------------------------------------------ the cover

test("cover ready and playing: the bar and the card show the same file", () => {
  const s = loaded(airplay())
  assert.equal(sel.wantedCoverUrl(s), COVER)
  assert.equal(sel.barView(s).coverFile, FILE)
  assert.equal(sel.cardView(s).coverFile, FILE)
})

test("cover loading: no file for the bar or the card (the card shows its placeholder)", () => {
  const s = loading(airplay())
  assert.equal(sel.barView(s).coverFile, "")
  assert.equal(sel.cardView(s).coverFile, "")
})

test("cover failed: no file for the bar or the card", () => {
  const s = failed(airplay())
  assert.equal(s.cover.status, "failed")
  assert.equal(sel.barView(s).coverFile, "")
  assert.equal(sel.cardView(s).coverFile, "")
})

test("barCover setting off: the bar has no cover, the card still shows it", () => {
  const s = loaded(airplay({ settings: { barCover: false } }))
  assert.equal(sel.barView(s).coverFile, "")
  assert.equal(sel.cardView(s).coverFile, FILE)
})

test("paused: the bar shows the speaker glyph, the card keeps the cover", () => {
  const s = loaded(airplay({ state: "paused" }))
  assert.equal(sel.barView(s).coverFile, "")
  assert.equal(sel.cardView(s).coverFile, FILE)
})

test("standby or not connected: no bar cover", () => {
  const s = loaded(airplay())
  assert.equal(sel.barView(run([poll([standbyItem])], s)).coverFile, "")
  assert.equal(sel.barView(run([{ type: E.SPEAKER_LOST, generation: 1, reason: "timeout", stage: "poll" }], s)).coverFile, "")
})

test("the input tile shows: no cover for the bar or the card", () => {
  const usb = fixture("player-data-usb.json")
  const s = run([poll([{ path: P.playerData, value: usb }])], loaded(airplay()))
  assert.equal(sel.showsInputTile(s), true)
  assert.equal(sel.barView(s).coverFile, "")
  assert.equal(sel.cardView(s).coverFile, "")
  assert.notEqual(sel.cardView(s).inputGlyph, "")
})

test("a new track before its cover/loading: the old file is not shown", () => {
  const s = loaded(airplay())
  const np = fixture("player-data-airplay.json")
  np[0].trackRoles.icon = "http://192.168.1.22:80/file/other.jpg"
  const next = run([poll([{ path: P.playerData, value: np }])], s)
  assert.notEqual(sel.wantedCoverUrl(next), COVER)
  assert.equal(next.cover.status, "ready")
  assert.equal(sel.barView(next).coverFile, "")
  assert.equal(sel.cardView(next).coverFile, "")
})

// ------------------------------------------------------------ ipc guards (Review Focus 4)

test("ipc: no volume step or mute while connecting or in standby", () => {
  const connecting = run(airplayEvents().slice(0, 2))
  assert.equal(connecting.speaker.connection, "connecting")
  assert.equal(sel.ipc(connecting).canStepVolume, false)
  assert.equal(sel.ipc(connecting).canMute, false)
  assert.equal(sel.ipc(connecting).canPower, false)
  assert.equal(sel.ipc(connecting).canSetVolume, false)
  const asleep = run([poll([standbyItem])], airplay())
  assert.equal(sel.ipc(asleep).canStepVolume, false)
  assert.equal(sel.ipc(asleep).canMute, false)
  assert.equal(sel.ipc(asleep).canPower, true)
  const on = airplay()
  assert.equal(sel.ipc(on).canStepVolume, true)
  assert.equal(sel.ipc(on).canSetVolume, true)
})

test("ipc: canMute is false while the source holds the mute", () => {
  const s = run([poll([{ path: P.mute, value: { type: "bool_", bool_: true } }])], airplay())
  assert.equal(sel.muteHeldBySource(s), true)
  assert.equal(sel.ipc(s).canStepVolume, true)
  assert.equal(sel.ipc(s).canMute, false)
})

test("ipc: ownsMediaKeys and canSeek are the selectors'", () => {
  const s = airplay({ roon: true })
  assert.equal(sel.ipc(s).ownsMediaKeys, sel.ownsMediaKeys(s))
  assert.equal(sel.ipc(s).canSeek, true)
  assert.equal(sel.ipc(airplay()).canSeek, false)
})

// ------------------------------------------------------------ the card

test("card: headline, source line and status as i18n keys and arguments", () => {
  const s = airplay()
  const c = sel.cardView(s)
  assert.deepEqual(c.headline, { text: "Dr. Music" })
  assert.deepEqual(c.sourceLine, [{ text: "AirPlay" }, { key: "medium.unknown", args: [] }])
  assert.deepEqual(c.status, { key: "status.connected", args: [{ key: "medium.unknown", args: [] }] })
  assert.equal(c.name, "LSX II")
  assert.equal(c.ready, true)
  assert.equal(c.pausable, false)
  assert.deepEqual(c.playPauseLabel, { key: "transport.stop", args: [] })
  assert.deepEqual(c.controls, { previous: false, next: false, playPause: true })
  assert.equal(c.volume, 35)
  assert.equal(c.canMute, true)
  assert.equal(c.volumeNote, null)
})

test("card: before the track is read the headline is loading; the status follows the connection", () => {
  const events = airplayEvents()
  assert.deepEqual(sel.cardView(run(events.slice(0, 2))).headline, { key: "loading", args: [] })
  assert.deepEqual(sel.cardView(run(events.slice(0, 2))).status, { key: "status.connecting", args: [] })
  assert.deepEqual(sel.cardView(run(events.slice(0, 1))).status, { key: "status.noSpeaker", args: [] })
  assert.deepEqual(sel.cardView(run([poll([standbyItem])], airplay())).status, { key: "status.standby", args: [] })
})

test("card: limits give the slider marks and the note", () => {
  const s = airplay({ settings: { limitMin: 10, limitMax: 60 } })
  const c = sel.cardView(s)
  assert.equal(c.limitsActive, true)
  assert.deepEqual(c.limitRange, { min: 10, max: 60 })
  assert.equal(c.limitLow, 10)
  assert.equal(c.limitHigh, 60)
  assert.deepEqual(c.volumeNote, { key: "volume.limited", args: [10, 60] })
  assert.equal(sel.cardView(airplay()).limitLow, null)
})

test("card: the input tiles say which is on, and how to switch", () => {
  const c = sel.cardView(airplay())
  const wifi = c.sources.find((x) => x.raw === "wifi")
  const usb = c.sources.find((x) => x.raw === "usb")
  assert.equal(wifi.active, true)
  assert.deepEqual(wifi.tip, { key: "source.current", args: [{ key: "medium.unknown", args: [] }] })
  assert.equal(usb.active, false)
  assert.deepEqual(usb.tip, { key: "source.switch", args: [{ key: "source.usb", args: [] }] })
  assert.equal(usb.glyph, Model.sourceGlyph("usb", "unknown"))
})

test("card clock, speaker: playTime runs on up to 2 s while playing", () => {
  const c = sel.cardView(airplay()).clock
  assert.deepEqual(c, { kind: "speaker", ms: 42000, at: 1000, playing: true, durationMs: 219000 })
  assert.equal(sel.clockPositionMs(c, 1500), 42500)
  assert.equal(sel.clockPositionMs(c, 9000), 44000)
  assert.equal(sel.clockPositionMs(Object.assign({}, c, { playing: false }), 9000), 42000)
  assert.equal(sel.clockPositionMs(Object.assign({}, c, { durationMs: 43000 }), 9000), 43000)
})

test("card clock, sender: the same position as senderPositionMs, held in the track", () => {
  const roon = airplay({ roon: true })
  assert.equal(sel.sender(roon), "roon")
  const rc = sel.cardView(roon).clock
  assert.equal(rc.kind, "sender")
  for (const now of [5000, 6500, 300000]) {
    const want = Math.max(0, Math.min(sel.senderPositionMs(roon, now), sel.playback(roon).durationMs))
    assert.equal(sel.clockPositionMs(rc, now), want)
  }
  const mass = airplay({ mass: true })
  assert.equal(sel.sender(mass), "mass")
  const mc = sel.cardView(mass).clock
  assert.equal(mc.kind, "sender")
  for (const now of [0, 10000, 900000]) {
    const want = Math.max(0, Math.min(sel.senderPositionMs(mass, now), sel.playback(mass).durationMs))
    assert.equal(sel.clockPositionMs(mc, now), want)
  }
  assert.equal(sel.clockPositionMs({ kind: "sender", ms: -1, at: 0, playing: false, durationMs: 100 }, 5), 0)
})

test("card clock, cliamp: QML reads MPRIS", () => {
  const usb = fixture("player-data-usb.json")
  const s = run([
    poll([{ path: P.physicalSource, value: { type: "kefPhysicalSource", kefPhysicalSource: "usb" } }, { path: P.playerData, value: usb }]),
    { type: E.CLIAMP_CHANGED, snapshot: { present: true, bus: "org.mpris.MediaPlayer2.cliamp", state: "playing", title: "Cliamp Song", lengthMs: 1000 } }
  ], airplay())
  assert.equal(sel.fromCliamp(s), true)
  const c = sel.cardView(s)
  assert.equal(c.clock.kind, "cliamp")
  // The MPRIS position (QML reads it) goes in; it is held at the length.
  assert.equal(sel.clockPositionMs(c.clock, 5000), 0)
  assert.equal(sel.clockPositionMs(c.clock, 5000, 400), 400)
  assert.equal(sel.clockPositionMs(c.clock, 5000, 9000), 1000)
  assert.equal(sel.clockPositionMs(c.clock, 5000, -5), 0)
  assert.equal(sel.clockPositionMs(c.clock, 5000, NaN), 0)
  assert.deepEqual(c.headline, { text: "Cliamp Song" })
  assert.deepEqual(c.sourceLine, [{ text: "cliamp" }, { key: "source.usb", args: [] }])
})

// ------------------------------------------------------------ settings

test("settings view: the token is never in a view, only whether it is set", () => {
  const s = run([{ type: E.MASS_FAILED, status: 401, text: TOKEN, check: true }], airplay({ mass: true, roon: true }))
  const all = [sel.barView(s), sel.cardView(s), sel.settingsView(s, { logPath: "/l" }), sel.statusView(s, 0),
    sel.views(s, {}), sel.ipc(s)]
  all.forEach((v) => assert.equal(JSON.stringify(v).indexOf(TOKEN), -1))
  const ok = sel.settingsView(airplay({ mass: true }))
  assert.equal(ok.mass.tokenSet, true)
  assert.equal(JSON.stringify(ok).indexOf(TOKEN), -1)
  assert.equal(JSON.stringify(sel.views(airplay({ mass: true }))).indexOf(TOKEN), -1)
  assert.equal(sel.settingsView(airplay()).mass.tokenSet, false)
})

test("settings view: mass.anySet is a URL or a token", () => {
  assert.equal(sel.settingsView(airplay()).mass.anySet, false)
  assert.equal(sel.settingsView(airplay({ mass: true })).mass.anySet, true)
  const urlOnly = reduce(airplay(), { type: E.UI_SETTINGS_CHANGED, patch: { mass: { url: MA_URL } } })
  assert.equal(sel.settingsView(urlOnly).mass.tokenSet, false)
  assert.equal(sel.settingsView(urlOnly).mass.anySet, true)
  const tokenOnly = reduce(airplay(), { type: E.MASS_TOKEN_LOADED, token: TOKEN })
  assert.equal(sel.settingsView(tokenOnly).mass.anySet, true)
})

test("settings view: Music Assistant and Roon status text and the dropdowns", () => {
  const s = airplay({ mass: true, roon: true, zones: [zone("z1", "playing"), zone("z2", "paused")] })
  const v = sel.settingsView(s, { logPath: "/state/kef-now/kef-now.log", roonHelper: "/p/bin/kef-now-roon" })
  assert.deepEqual(v.mass.statusText, { key: "mass.ok", args: ["KEF"] })
  assert.deepEqual(v.mass.options, [
    { value: "", label: { key: "mass.autoNamed", args: ["KEF"] } },
    { value: "kef", label: { key: "mass.thisSpeaker", args: ["KEF"] } }
  ])
  assert.deepEqual(v.roon.statusText, { key: "roon.connectedZone", args: ["Core", "LSX II"] })
  assert.deepEqual(v.roon.zones, [{ id: "z1", name: "LSX II" }, { id: "z2", name: "Kitchen" }])
  assert.deepEqual(v.roon.zoneOptions, [
    { value: "", label: { key: "roon.autoNamed", args: ["LSX II"] } },
    { value: "z1", label: { text: "LSX II" } },
    { value: "z2", label: { text: "Kitchen" } }
  ])
  assert.equal(v.logPath, "/state/kef-now/kef-now.log")
  assert.equal(v.roonHelper, "/p/bin/kef-now-roon")

  const gone = run([{ type: E.UI_SETTINGS_CHANGED, patch: { roon: { zone: "z9" }, mass: { player: "p9" } } }], s)
  const g = sel.settingsView(gone)
  assert.deepEqual(g.roon.zoneOptions[g.roon.zoneOptions.length - 1], { value: "z9", label: { key: "roon.goneZone", args: [] } })
  assert.deepEqual(g.roon.statusText, { key: "roon.zoneGone", args: [] })
  assert.deepEqual(g.mass.options[0], { value: "", label: { key: "mass.auto", args: [] } })
  assert.deepEqual(g.mass.options[g.mass.options.length - 1], { value: "p9", label: { key: "mass.gonePlayer", args: [] } })
  assert.deepEqual(sel.settingsView(airplay()).mass.statusText, { key: "mass.off", args: [] })
})

test("settings view: the media keys zone is off or a zone's name, a group's first output", () => {
  const zones = [zone("z1", "playing"), Object.assign(zone("z2", "paused"), { name: "Desk + 1" })]
  const s = airplay({ roon: true, zones: zones })
  const off = { value: "", label: { key: "roon.mediaZoneOff", args: [] } }
  assert.equal(sel.settingsView(s).roon.mediaZone, "")
  assert.deepEqual(sel.settingsView(s).roon.mediaZoneOptions,
    [off, { value: "LSX II", label: { text: "LSX II" } }, { value: "Desk", label: { text: "Desk" } }])
  const pick = (name) => sel.settingsView(run([{ type: E.UI_SETTINGS_CHANGED, patch: { roon: { mediaZone: name } } }], s)).roon
  assert.equal(pick("Desk").mediaZoneOptions.length, 3)
  assert.deepEqual(pick("Attic").mediaZoneOptions[3], { value: "Attic", label: { key: "roon.goneZone", args: [] } })
})

// ------------------------------------------------------------ status (IPC)

test("statusView: today's status JSON for the AirPlay fixture", () => {
  assert.deepEqual(sel.statusView(airplay(), 5000), {
    host: HOST, connection: "connected", name: "LSX II", status: "",
    roon: null, musicAssistant: null,
    source: "wifi", sender: "", volume: 35, muted: false, state: "playing",
    title: "Dr. Music", artist: "Blue Öyster Cult",
    positionMs: 42000, durationMs: 219000, canSeek: false,
    origin: "kef", cliamp: null
  })
})

test("statusView: Roon, Music Assistant and cliamp parts; the sender's position at nowMs", () => {
  const s = run([{ type: E.CLIAMP_CHANGED, snapshot: { present: true, bus: "org.mpris.MediaPlayer2.cliamp", state: "paused", title: "C" } },
    { type: E.CLIAMP_STATION, name: "Radio" }], airplay({ roon: true, mass: true }))
  const v = sel.statusView(s, 7000)
  assert.deepEqual(v.roon, { status: "connected", core: "Core", zone: "LSX II", state: "playing", title: "Dr. Music" })
  assert.deepEqual(v.musicAssistant, { url: MA_URL, status: "ok", player: "KEF", state: "playing", title: "Dr. Music" })
  assert.deepEqual(v.cliamp, { bus: "org.mpris.MediaPlayer2.cliamp", state: "paused", title: "C", artist: sel.playback(s).artist,
    station: "Radio", enabled: true })
  assert.equal(v.positionMs, sel.senderPositionMs(s, 7000))
})

// ------------------------------------------------------------ views$ (Review Focus 5)

function storeWith(events) {
  const store = createStore(fakePorts(), { effects: [] })
  events.forEach(store.dispatch)
  const seen = []
  const sub = store.views$.subscribe((v) => seen.push(v))
  return { store, seen, sub }
}

test("views$: { bar, card, settings, eq, live }, with the store's paths in settings", () => {
  const t = storeWith(airplayEvents())
  assert.deepEqual(Object.keys(t.seen[0]).sort(), ["bar", "card", "eq", "live", "settings"])
  assert.equal(t.seen[0].settings.logPath, "/state/kef-now/kef-now.log")
  assert.deepEqual(t.seen[0].card, sel.cardView(t.store.getState()))
})

test("viewsDistinct: 10 Roon seeks for another zone emit no new card", () => {
  const t = storeWith(airplayEvents({ roon: true, zones: [zone("z1", "paused"), zone("z2", "playing")] }))
  const first = t.seen[t.seen.length - 1]
  const before = t.seen.length
  for (let i = 1; i <= 10; i++) t.store.dispatch({ type: E.ROON_LINE, event: { event: "seek", zone: "z2", seconds: i }, at: 6000 + i * 1000 })
  assert.equal(t.seen.length, before)
  assert.equal(t.seen[t.seen.length - 1].card, first.card)
})

test("viewsDistinct: a seek for the speaker's zone gives a new card, the same bar and settings", () => {
  const t = storeWith(airplayEvents({ roon: true }))
  const first = t.seen[t.seen.length - 1]
  t.store.dispatch({ type: E.ROON_LINE, event: { event: "seek", zone: "z1", seconds: 31 }, at: 6000 })
  const last = t.seen[t.seen.length - 1]
  assert.notEqual(last.card, first.card)
  assert.equal(last.card.clock.ms, 31000)
  assert.equal(last.bar, first.bar)
  assert.equal(last.settings, first.settings)
})

test("viewsDistinct: the same player data or Music Assistant answer again emits no new views", () => {
  const t = storeWith(airplayEvents({ mass: true }))
  const first = t.seen[t.seen.length - 1]
  const before = t.seen.length
  t.store.dispatch(poll([playerData()], 1000))
  t.store.dispatch(massFound())
  assert.notEqual(t.store.getState().speaker.nowPlaying, undefined)
  assert.equal(t.seen.length, before)
  assert.equal(t.seen[t.seen.length - 1], first)
})

test("viewsDistinct: a volume change gives a new card only", () => {
  const t = storeWith(airplayEvents())
  const first = t.seen[t.seen.length - 1]
  t.store.dispatch({ type: E.UI_VOLUME_SET, value: 40 })
  const last = t.seen[t.seen.length - 1]
  assert.equal(last.card.volume, 40)
  assert.notEqual(last.card, first.card)
  assert.equal(last.bar, first.bar)
  assert.equal(last.settings, first.settings)
})

test("viewsDistinct: opening Settings gives new settings only", () => {
  const t = storeWith(airplayEvents())
  const first = t.seen[t.seen.length - 1]
  t.store.dispatch({ type: E.UI_SETTINGS_OPEN })
  const last = t.seen[t.seen.length - 1]
  assert.equal(last.settings.open, true)
  assert.notEqual(last.settings, first.settings)
  assert.equal(last.card, first.card)
  assert.equal(last.bar, first.bar)
})
