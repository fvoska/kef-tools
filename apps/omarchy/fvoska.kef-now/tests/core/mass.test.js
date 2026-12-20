// The Music Assistant slice, effect, selectors and log lines. Today's
// behavior: Service.qml secrets and Music Assistant sections (loadMassToken,
// migrateMassToken, setMassToken, massRequest, massFind, massCheck, the
// massPoll / massPollSoon / massPollAfterSeek timers, massWatch).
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
const { massEffect, massRequest, massFind } = require("../../core/effects/mass.js")
const { fakePorts } = require("../helpers/ports.js")

const fixtures = path.resolve(__dirname, "../../../../macos/Tests/KefKitTests/Fixtures")
const airplay = JSON.parse(fs.readFileSync(path.join(fixtures, "player-data-airplay.json"), "utf8"))

const HOST = "192.168.1.22"
const URL = "http://ma.local:8095"
const TOKEN = "secret-token-123"
const LEGACY = "/cfg/kef-now/music-assistant.token"
const LOOKUP = ["secret-tool", "lookup", "service", "kef-now", "key", "music-assistant-token"]

const player = (id, extra) => Object.assign({
  player_id: id, type: "player", display_name: "KEF " + id, available: true, playback_state: "playing",
  device_info: { identifiers: { ip_address: HOST } }, current_media: { title: "Song", elapsed_time: 10, elapsed_time_last_updated: 1000 }
}, extra)
const ok = (json, dateMs) => ({ ok: true, status: 200, json: json, text: JSON.stringify(json), dateMs: dateMs || 0 })
const fail = (status, text) => ({ ok: false, status: status, json: null, text: text || "", dateMs: 0 })
const queue = { queue_id: "q-kef", state: "paused", current_item: { name: "Song" } }

const cmdOf = (req) => JSON.parse(req.body).command

function setup(opts) {
  const o = opts || {}
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity // the polls run every 5000 ms
  const ports = fakePorts(Object.assign({ now: () => scheduler.now() }, o.ports))
  const seen = []
  const record = (event$) => event$.pipe(Rx.tap((e) => seen.push(e)), Rx.ignoreElements())
  const store = createStore(ports, { scheduler: scheduler, effects: [record, massEffect] })
  const runs = () => ports.callsTo("run").map((c) => c.args)
  const answerRun = (argv0, value) => ports.answer("run", (argv) => argv.indexOf(argv0) >= 0 || argv[0] === argv0, value)
  const http = () => ports.callsTo("http").map((c) => c.args[0])
  const openHttp = () => ports.open("http").map((c) => c.args[0])
  const answerHttp = (command, value) => ports.answer("http", (req) => cmdOf(req) === command, value)
  const mass = () => store.getState().mass
  const lines = () => seen.filter((e) => e.type === E.LOG_LINE).map((e) => e.level + " " + e.text)
  const at = (ms, fn) => scheduler.schedule(fn, ms)
  return { scheduler, ports, store, seen, runs, answerRun, http, openHttp, answerHttp, mass, lines, at }
}

// Settings read, and the keyring gives the token: a check starts.
function configured(settings, opts) {
  const t = setup(opts)
  t.store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify(Object.assign({ host: HOST, musicAssistant: { url: URL, player: "" } }, settings)) })
  t.answerRun("lookup", { code: 0, stdout: TOKEN + "\n" })
  return t
}

// The speaker plays AirPlay (no controls of its own): massWatch, once MA is ok.
function airplayPlaying(store, title) {
  const np = JSON.parse(JSON.stringify(airplay))
  if (title) np[0].trackRoles.title = title
  if (store.getState().speaker.generation !== 1) store.dispatch({ type: E.SPEAKER_CONNECTING, generation: 1 })
  store.dispatch({ type: E.SPEAKER_POLLED, generation: 1, at: 0, items: [
    { path: Model.paths.physicalSource, value: { type: "kefPhysicalSource", kefPhysicalSource: "wifi" } },
    { path: Model.paths.playerData, value: np }] })
}

function foundOk(t) {
  t.answerHttp("players/all", ok([player("kef")]))
  t.answerHttp("player_queues/get_active_queue", ok(queue))
}

// ------------------------------------------------------------ slice

test("initial mass slice", () => {
  assert.deepEqual(initialState().mass, { token: "", tokenLoaded: false, status: "", playerName: "", players: [], player: null })
})

test("mass/failed: 401/403 is auth, or haToken for a Home Assistant token; else unreachable", () => {
  const jwt = (claims) => "x." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".y"
  const withToken = (token) => reduce(initialState(), { type: E.MASS_TOKEN_LOADED, token: token })
  const failed = (s, status) => reduce(s, { type: E.MASS_FAILED, status: status, text: "" }).mass.status
  assert.equal(failed(withToken("abc"), 401), "auth")
  assert.equal(failed(withToken("abc"), 403), "auth")
  assert.equal(failed(withToken(jwt({ iss: "x", iat: 1, exp: 2 })), 401), "haToken")
  assert.equal(failed(withToken("abc"), 500), "unreachable")
  assert.equal(failed(withToken("abc"), 0), "unreachable")
})

test("mass/found: options for Settings, the queue's id and state, MA's clock skew taken out", () => {
  let s = reduce(initialState(), { type: E.SETTINGS_READ, text: JSON.stringify({ host: HOST }) })
  const p = Model.massPickPlayer([player("kef")], HOST, "")
  s = reduce(s, { type: E.MASS_FOUND, players: [player("kef"), player("other", { display_name: "Other", device_info: {} })],
    player: p, queue: Model.massQueue(queue), serverMs: 1000000 + 60000, at: 1000000 })
  assert.equal(s.mass.status, "ok")
  assert.equal(s.mass.playerName, "KEF kef")
  assert.equal(s.mass.player.queueId, "q-kef")
  assert.equal(s.mass.player.state, "paused")
  assert.equal(s.mass.player.elapsedAt, 1000000 - 60000)
  assert.deepEqual(s.mass.players.map((x) => [x.id, x.matches]), [["kef", true], ["other", false]])
})

test("mass/found without a player: noPlayer, or chosenGone when one was chosen", () => {
  const found = { type: E.MASS_FOUND, players: [], player: null, queue: null, serverMs: NaN, at: 0 }
  let s = reduce(initialState(), { type: E.SETTINGS_READ, text: JSON.stringify({ host: HOST }) })
  assert.equal(reduce(s, found).mass.status, "noPlayer")
  s = reduce(s, { type: E.UI_SETTINGS_CHANGED, patch: { mass: { player: "gone" } } })
  assert.equal(reduce(s, found).mass.status, "chosenGone")
})

// ------------------------------------------------------------ the token

test("start-up: the token from the keyring; the old file is not read", () => {
  const t = setup()
  assert.deepEqual(t.runs(), [[LOOKUP, {}]])
  assert.equal(t.mass().tokenLoaded, false)
  t.answerRun("lookup", { code: 0, stdout: "  " + TOKEN + "\n" })
  assert.equal(t.mass().token, TOKEN)
  assert.equal(t.mass().tokenLoaded, true)
  assert.equal(t.runs().length, 1)
  assert.deepEqual(t.lines(), [])
})

test("start-up: the keyring service comes from ports.secretService", () => {
  const t = setup({ ports: { secretService: "kef-now-test" } })
  assert.deepEqual(t.runs()[0][0], ["secret-tool", "lookup", "service", "kef-now-test", "key", "music-assistant-token"])
})

test("start-up: not in the keyring (exit 1), no old file: loaded with no token, no warning", () => {
  const t = setup()
  t.answerRun("lookup", { code: 1, stdout: "" })
  assert.deepEqual(t.runs()[1], [["cat", LEGACY], {}])
  t.answerRun("cat", { code: 1, stdout: "" })
  assert.equal(t.mass().tokenLoaded, true)
  assert.equal(t.mass().token, "")
  assert.deepEqual(t.lines(), [])
})

test("start-up: the keyring cannot be asked: a warning, then the old file", () => {
  const t = setup()
  t.answerRun("lookup", { code: -1, stdout: "" })
  assert.deepEqual(t.lines(), ["warn keyring lookup failed; is a Secret Service (gnome-keyring) running?"])
  assert.deepEqual(t.runs()[1][0], ["cat", LEGACY])
})

test("start-up: the old file's token moves into the keyring (through env, not argv), then the file goes", () => {
  const t = setup()
  t.answerRun("lookup", { code: 1, stdout: "" })
  t.answerRun("cat", { code: 0, stdout: TOKEN + "\n" })
  const store = t.runs()[2]
  assert.deepEqual(store[0], ["sh", "-c", "printf %s \"$KEF_NOW_SECRET\" | secret-tool store --label=\"$1\" service \"$3\" key \"$2\"",
    "kef-now", "KEF Now: Music Assistant token", "music-assistant-token", "kef-now"])
  assert.ok(store[0].every((a) => a.indexOf(TOKEN) < 0), "the token is not on the command line")
  assert.deepEqual(store[1], { env: { KEF_NOW_SECRET: TOKEN } })
  assert.equal(t.mass().tokenLoaded, false)
  t.answerRun("sh", { code: 0, stdout: "" })
  assert.deepEqual(t.runs()[3], [["rm", "-f", "--", LEGACY], {}])
  assert.equal(t.mass().token, TOKEN)
  assert.deepEqual(t.lines(), ["info moved the Music Assistant token from " + LEGACY + " into the keyring"])
})

test("start-up: the move fails: the file stays and its token is used", () => {
  const t = setup()
  t.answerRun("lookup", { code: 1, stdout: "" })
  t.answerRun("cat", { code: 0, stdout: TOKEN })
  t.answerRun("sh", { code: 1, stdout: "" })
  assert.equal(t.runs().length, 3, "no rm")
  assert.equal(t.mass().token, TOKEN)
  assert.deepEqual(t.lines(), ["error could not move the Music Assistant token into the keyring; left it in " + LEGACY])
})

test("ui/massTokenSet: saved in the keyring, then used", () => {
  const t = setup()
  t.answerRun("lookup", { code: 0, stdout: "old" })
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: "  " + TOKEN + " " })
  const store = t.runs()[1]
  assert.equal(store[0][0], "sh")
  assert.deepEqual(store[1], { env: { KEF_NOW_SECRET: TOKEN } })
  assert.equal(t.mass().token, "old", "not before the keyring has it")
  t.answerRun("sh", { code: 0, stdout: "" })
  assert.equal(t.mass().token, TOKEN)
  assert.deepEqual(t.lines(), ["info Music Assistant token saved in the keyring"])
})

test("ui/massTokenSet \"\": removed from the keyring", () => {
  const t = setup()
  t.answerRun("lookup", { code: 0, stdout: TOKEN })
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: "" })
  assert.deepEqual(t.runs()[1], [["secret-tool", "clear", "service", "kef-now", "key", "music-assistant-token"], {}])
  t.answerRun("clear", { code: 0, stdout: "" })
  assert.equal(t.mass().token, "")
  assert.deepEqual(t.lines(), ["info Music Assistant token removed from the keyring"])
})

test("ui/massTokenSet fails: status keyring, the old token stays", () => {
  const t = setup()
  t.answerRun("lookup", { code: 0, stdout: "old" })
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: "new" })
  t.answerRun("sh", { code: 1, stdout: "" })
  assert.equal(t.mass().status, "keyring")
  assert.equal(t.mass().token, "old")
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: "" })
  t.answerRun("clear", { code: -1, stdout: "" })
  assert.deepEqual(t.lines(), [
    "error could not save the Music Assistant token in the keyring",
    "error could not remove the Music Assistant token in the keyring"
  ])
})

// ------------------------------------------------------------ the check

test("a check: players/all with the token, then the picked player's active queue", () => {
  const t = configured()
  assert.equal(t.mass().status, "checking")
  const reqs = t.http()
  assert.equal(reqs.length, 1)
  assert.deepEqual(reqs[0], {
    method: "POST", url: URL + "/api", timeoutMs: 5000, maxBytes: 4 * 1024 * 1024,
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + TOKEN },
    body: JSON.stringify({ command: "players/all", args: {} })
  })
  t.answerHttp("players/all", ok([player("kef")]))
  assert.equal(t.mass().status, "checking", "not before the queue")
  assert.deepEqual(JSON.parse(t.http()[1].body), { command: "player_queues/get_active_queue", args: { player_id: "kef" } })
  t.answerHttp("player_queues/get_active_queue", ok(queue))
  assert.equal(t.mass().status, "ok")
  assert.equal(t.mass().playerName, "KEF kef")
  assert.equal(t.mass().player.queueId, "q-kef")
  const found = t.seen.find((e) => e.type === E.MASS_FOUND)
  assert.equal(found.check, true)
})

test("a check: a failed queue request still finds the player, without a queue", () => {
  const t = configured()
  t.answerHttp("players/all", ok([player("kef")]))
  t.answerHttp("player_queues/get_active_queue", fail(500))
  assert.equal(t.mass().status, "ok")
  assert.equal(t.mass().player.queueId, undefined)
  assert.equal(t.mass().player.state, "playing")
})

test("a check: no player at the speaker's address is noPlayer, no queue request", () => {
  const t = configured()
  t.answerHttp("players/all", ok([player("roam", { device_info: { identifiers: { ip_address: "10.0.0.9" } } })]))
  assert.equal(t.mass().status, "noPlayer")
  assert.equal(t.mass().players.length, 1)
  assert.equal(t.http().length, 1)
})

test("a check: the chosen player is gone: chosenGone", () => {
  const t = configured({ musicAssistant: { url: URL, player: "gone" } })
  t.answerHttp("players/all", ok([player("kef")]))
  assert.equal(t.mass().status, "chosenGone")
})

test("a check: players/all fails: auth or unreachable, no player", () => {
  const t = configured()
  t.answerHttp("players/all", fail(401, "bad token"))
  assert.equal(t.mass().status, "auth")
  assert.equal(t.mass().player, null)
  t.store.dispatch({ type: E.UI_MASS_CHECK })
  t.answerHttp("players/all", fail(0))
  assert.equal(t.mass().status, "unreachable")
})

test("a check needs a URL and a token; without either the slice is cleared", () => {
  const t = configured()
  foundOk(t)
  assert.equal(t.mass().status, "ok")
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { mass: { url: "" } } })
  assert.deepEqual(t.mass(), Object.assign(initialState().mass, { token: TOKEN, tokenLoaded: true }))
  assert.equal(t.openHttp().length, 0)
})

test("a check with no speaker host and no chosen player is noPlayer, without a request", () => {
  const t = configured({ host: "" })
  assert.equal(t.mass().status, "noPlayer")
  assert.equal(t.http().length, 0)
})

test("no URL at start: no request, no event", () => {
  const t = setup()
  t.store.dispatch({ type: E.SETTINGS_MISSING })
  t.answerRun("lookup", { code: 0, stdout: TOKEN })
  assert.equal(t.http().length, 0)
  assert.equal(t.mass().status, "")
  assert.ok(!t.seen.some((e) => e.type === E.MASS_IDLE))
})

test("a check runs again on host, URL, token and chosen player changes, and on ui/massCheck", () => {
  const t = configured()
  foundOk(t)
  const count = () => t.http().filter((r) => cmdOf(r) === "players/all").length
  assert.equal(count(), 1)
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { host: "192.168.1.23" } })
  assert.equal(count(), 2)
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { mass: { url: "http://ma2.local:8095" } } })
  assert.equal(count(), 3)
  assert.equal(t.http()[t.http().length - 1].url, "http://ma2.local:8095/api")
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { mass: { player: "kef" } } })
  assert.equal(count(), 4)
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: "other" })
  t.answerRun("sh", { code: 0, stdout: "" })
  assert.equal(count(), 5)
  assert.equal(t.http()[t.http().length - 1].headers.Authorization, "Bearer other")
  t.store.dispatch({ type: E.UI_MASS_CHECK })
  assert.equal(count(), 6)
  // A change of something else does not check.
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 4 } })
  assert.equal(count(), 6)
})

test("only the newest check sets the status: an old reply is dropped", () => {
  const t = configured()
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { mass: { player: "kef" } } })
  assert.equal(t.openHttp().length, 2)
  // The first request's reply arrives late.
  answerNth(t, 0, fail(401))
  assert.equal(t.mass().status, "checking")
  answerNth(t, 1, ok([player("kef")]))
  t.answerHttp("player_queues/get_active_queue", ok(queue))
  assert.equal(t.mass().status, "ok")
  assert.ok(!t.seen.some((e) => e.type === E.MASS_FAILED))
})

// Answers the n-th http call, open or not (an unsubscribed one goes nowhere).
function answerNth(t, n, value) {
  const c = t.ports.callsTo("http")[n]
  c.answered = true
  c.subject.next(value)
  c.subject.complete()
}

// ------------------------------------------------------------ polling

test("massWatch: set up, ok, and the speaker plays AirPlay (no controls of its own)", () => {
  const t = configured()
  assert.equal(sel.massConfigured(t.store.getState()), true)
  foundOk(t)
  assert.equal(sel.massWatch(t.store.getState()), false, "not while the speaker plays nothing")
  airplayPlaying(t.store)
  assert.equal(sel.massWatch(t.store.getState()), true)
  t.store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { mass: { url: "" } } })
  assert.equal(sel.massConfigured(t.store.getState()), false)
  assert.equal(sel.massWatch(t.store.getState()), false)
})

test("while massWatch: asked every 5000 ms; not when it ends", () => {
  const t = configured()
  foundOk(t)
  airplayPlaying(t.store)
  const all = () => t.http().filter((r) => cmdOf(r) === "players/all").length
  // The track change (nothing → Dr. Music) asks at 400 ms too.
  t.at(399, () => assert.equal(all(), 1))
  t.at(400, () => { assert.equal(all(), 2); foundOk(t) })
  t.at(4999, () => assert.equal(all(), 2))
  t.at(5000, () => { assert.equal(all(), 3); foundOk(t) })
  t.at(10001, () => { // the interval's next tick was scheduled after this check: look just after it
    assert.equal(all(), 4)
    assert.ok(t.seen.filter((e) => e.type === E.MASS_FOUND).every((e, i) => e.check === (i === 0)))
    t.answerHttp("players/all", ok([])) // no player: noPlayer, massWatch ends
  })
  t.at(30000, () => assert.equal(all(), 4))
  t.scheduler.flush()
})

test("not massWatch: no polls, the track change asks nothing", () => {
  const t = configured()
  t.answerHttp("players/all", fail(500))
  airplayPlaying(t.store)
  t.scheduler.flush()
  assert.equal(t.http().length, 1)
})

test("400 ms after a track change; a second change restarts the wait", () => {
  const t = configured()
  foundOk(t)
  airplayPlaying(t.store)
  t.at(300, () => airplayPlaying(t.store, "Next Song"))
  const all = () => t.http().filter((r) => cmdOf(r) === "players/all").length
  t.at(699, () => assert.equal(all(), 1))
  t.at(701, () => { assert.equal(all(), 2); foundOk(t) }) // the timer started at 300: look just after it
  t.at(4000, () => t.store.dispose())
  t.scheduler.flush()
})

test("2500 ms after mass/seekSent", () => {
  const t = configured()
  foundOk(t)
  airplayPlaying(t.store)
  t.at(400, () => foundOk(t))
  t.at(1000, () => t.store.dispatch({ type: E.MASS_SEEK_SENT }))
  const all = () => t.http().filter((r) => cmdOf(r) === "players/all").length
  t.at(3499, () => assert.equal(all(), 2))
  t.at(3501, () => assert.equal(all(), 3)) // the timer started at 1000: look just after it
  t.at(4000, () => t.store.dispose())
  t.scheduler.flush()
})

test("a poll that does not run does not cancel a check in flight", () => {
  const t = configured()
  foundOk(t)
  airplayPlaying(t.store)
  t.at(100, () => t.store.dispatch({ type: E.UI_MASS_CHECK })) // checking: massWatch ends
  t.at(400, () => { // the track-change poll fires, but does not run
    assert.equal(t.openHttp().length, 1)
    foundOk(t)
    assert.equal(t.mass().status, "ok")
  })
  t.at(1000, () => t.store.dispose())
  t.scheduler.flush()
})

// ------------------------------------------------------------ helpers for Task 8

function stateFor() {
  let s = reduce(initialState(), { type: E.SETTINGS_READ, text: JSON.stringify({ host: HOST, musicAssistant: { url: URL } }) })
  return reduce(s, { type: E.MASS_TOKEN_LOADED, token: TOKEN })
}

test("massRequest: one reply; over 4 MiB is a failure; serverMs from dateMs (NaN when none)", () => {
  const ports = fakePorts()
  const out = []
  massRequest(ports, stateFor(), "players/cmd/play_pause", { player_id: "kef" }).subscribe((r) => out.push(r))
  assert.deepEqual(JSON.parse(ports.callsTo("http")[0].args[0].body), { command: "players/cmd/play_pause", args: { player_id: "kef" } })
  ports.answer("http", () => true, ok({ x: 1 }, 1700000000000))
  assert.deepEqual(out[0], { ok: true, status: 200, json: { x: 1 }, text: "{\"x\":1}", serverMs: 1700000000000 })

  massRequest(ports, stateFor(), "players/all").subscribe((r) => out.push(r))
  ports.answer("http", () => true, { ok: true, status: 200, json: null, text: "x".repeat(4 * 1024 * 1024 + 1), dateMs: 0 })
  assert.equal(out[1].ok, false)
  assert.equal(out[1].text, "response too large")
  assert.ok(Number.isNaN(out[1].serverMs))

  massRequest(ports, stateFor(), "players/all").subscribe((r) => out.push(r))
  ports.answer("http", () => true, { ok: true, status: 200, json: null, text: "not json", dateMs: 0 })
  assert.equal(out[2].ok, false, "a reply that does not parse is a failure")

  massRequest(fakePorts({ http: () => Rx.throwError(() => new Error("boom")) }), stateFor(), "players/all").subscribe((r) => out.push(r))
  assert.equal(out[3].ok, false)
  massRequest(fakePorts({ http: () => Rx.EMPTY }), stateFor(), "players/all").subscribe((r) => out.push(r))
  assert.equal(out[4].ok, false)
})

test("massFind: one mass/found or mass/failed event", () => {
  const ports = fakePorts({ now: () => 5000 })
  const out = []
  massFind(ports, stateFor(), false).subscribe((e) => out.push(e))
  ports.answer("http", (r) => cmdOf(r) === "players/all", ok([player("kef")], 6000))
  ports.answer("http", (r) => cmdOf(r) === "player_queues/get_active_queue", ok(queue))
  assert.equal(out.length, 1)
  assert.equal(out[0].type, E.MASS_FOUND)
  assert.equal(out[0].player.id, "kef")
  assert.deepEqual(out[0].queue, Model.massQueue(queue))
  assert.equal(out[0].serverMs, 6000)
  assert.equal(out[0].at, 5000)
  assert.equal(out[0].check, false)

  massFind(ports, stateFor(), true).subscribe((e) => out.push(e))
  ports.answer("http", () => true, fail(503, "down"))
  assert.deepEqual(out[1], { type: E.MASS_FAILED, status: 503, text: "down", check: true })
})

// ------------------------------------------------------------ log lines

test("describe: a failed players/all, and the answer to a check", () => {
  let s = stateFor()
  const failed = { type: E.MASS_FAILED, status: 401, text: "bad", check: true }
  let n = reduce(s, failed)
  assert.deepEqual(describe(s, n, failed), [
    { level: "warn", text: "Music Assistant players/all failed: HTTP 401 bad" },
    { level: "info", text: "Music Assistant check: auth" }
  ])
  const pollFailed = { type: E.MASS_FAILED, status: 0, text: "", check: false }
  assert.deepEqual(describe(s, reduce(s, pollFailed), pollFailed), [
    { level: "warn", text: "Music Assistant players/all failed: no answer " }
  ])
  const found = { type: E.MASS_FOUND, players: [player("kef")], player: Model.massPickPlayer([player("kef")], HOST, ""),
    queue: Model.massQueue(queue), serverMs: NaN, at: 0, check: true }
  n = reduce(s, found)
  assert.deepEqual(describe(s, n, found), [{ level: "info", text: "Music Assistant check: KEF kef (paused)" }])
  const none = Object.assign({}, found, { player: null, queue: null })
  assert.deepEqual(describe(s, reduce(s, none), none), [{ level: "info", text: "Music Assistant check: noPlayer" }])
  const poll = Object.assign({}, found, { check: false })
  assert.deepEqual(describe(s, reduce(s, poll), poll), [])
})

test("describe: Music Assistant settings changed in the UI; a hand edit logs none", () => {
  const s = stateFor()
  const ch = (patch) => { const e = { type: E.UI_SETTINGS_CHANGED, patch: patch }; return describe(s, reduce(s, e), e) }
  assert.deepEqual(ch({ mass: { url: "http://other:8095" } }), [{ level: "info", text: "Music Assistant: http://other:8095" }])
  assert.deepEqual(ch({ mass: { url: "" } }), [{ level: "info", text: "Music Assistant: (none)" }])
  assert.deepEqual(ch({ mass: { player: "kef" } }), [{ level: "info", text: "Music Assistant player: kef" }])
  const s2 = reduce(s, { type: E.UI_SETTINGS_CHANGED, patch: { mass: { player: "kef" } } })
  const back = { type: E.UI_SETTINGS_CHANGED, patch: { mass: { player: "" } } }
  assert.deepEqual(describe(s2, reduce(s2, back), back), [{ level: "info", text: "Music Assistant player: matched by IP" }])
  const read = { type: E.SETTINGS_READ, text: JSON.stringify({ host: HOST, musicAssistant: { url: "http://x:1" } }) }
  assert.deepEqual(describe(s, reduce(s, read), read).filter((l) => l.text.indexOf("Music Assistant") >= 0), [])
})

test("the token is in no log line", () => {
  // Every path that handles the token: lookup, migration, set, checks that
  // fail and succeed. Then every event is replayed through describe.
  const t = setup()
  t.store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify({ host: HOST, musicAssistant: { url: URL } }) })
  t.answerRun("lookup", { code: 1, stdout: "" })
  t.answerRun("cat", { code: 0, stdout: TOKEN })
  t.answerRun("sh", { code: 0, stdout: "" })
  t.answerHttp("players/all", fail(401, "unauthorized"))
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: TOKEN + "-2" })
  t.answerRun("sh", { code: 1, stdout: "" })
  t.store.dispatch({ type: E.UI_MASS_TOKEN_SET, token: TOKEN + "-3" })
  t.answerRun("sh", { code: 0, stdout: "" })
  foundOk(t)
  assert.equal(t.mass().status, "ok")
  let prev = initialState()
  const texts = []
  t.seen.forEach((e) => {
    const next = reduce(prev, e)
    describe(prev, next, e).forEach((l) => texts.push(l.text))
    if (e.type === E.LOG_LINE) texts.push(e.text)
    prev = next
  })
  assert.ok(texts.length >= 5)
  texts.forEach((text) => assert.ok(text.indexOf(TOKEN) < 0, "token in: " + text))
})
