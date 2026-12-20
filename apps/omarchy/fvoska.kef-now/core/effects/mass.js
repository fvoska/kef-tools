// Music Assistant (today's Service.qml secrets and Music Assistant sections).
//
// The token lives in the desktop keyring (the Secret Service, through
// secret-tool) under service=<ports.secretService> and
// key=music-assistant-token. At start it is looked up; when the keyring has
// none, the token of the old file (<config>/music-assistant.token) is moved
// into the keyring and the file removed. A secret goes to secret-tool
// through the environment, never on a command line (which other users can
// read in ps).
//
// A check (players/all, then the picked player's active queue) runs when the
// speaker host, the URL, the token or the chosen player change, and on
// ui/massCheck. While selectors.massWatch is true, Music Assistant is asked
// again every 5000 ms, 400 ms after a track change and 2500 ms after a seek
// (mass/seekSent), and on mass/refreshWanted (transport wants fresh state).
// Only the newest of these sets the status: a new one cancels the one in
// flight (switchMap).
//
// For Task 8 (transport):
//   massRequest(ports, state, command, args) → Observable<{ ok, status, json, text, serverMs }>
//     POST <url>/api with the token; one reply, always (a failure is a reply that is not ok).
//   massFind(ports, state, check) → Observable<mass/found | mass/failed>
//     one event; dispatch it, then read state.mass.player.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var trackText = require("../describe.js").trackText
var MAX_TOKEN = require("../slices/mass.js").MAX_TOKEN

var TIMEOUT_MS = 5000
var MAX_REPLY = 4 * 1024 * 1024
var POLL_MS = 5000
var AFTER_TRACK_MS = 400
// After a seek MA restarts the stream; asked at once, it may still report
// the old position, and the bar would jump back until the next poll.
var AFTER_SEEK_MS = 2500

var TOKEN_KEY = "music-assistant-token"
var TOKEN_LABEL = "KEF Now: Music Assistant token"
var NO_RUN = { code: -1, stdout: "" }
var NO_ANSWER = { ok: false, status: 0, json: null, text: "", dateMs: 0 }

function line(level, text) { return { type: E.LOG_LINE, level: level, text: text } }
function tokenLoaded(token) { return { type: E.MASS_TOKEN_LOADED, token: token } }
function legacyTokenPath(ports) { return ports.paths.config + "/music-assistant.token" }

// One run of a command: always one { code, stdout }.
function run(ports, argv, opts) {
  return Rx.defer(function () { return ports.run(argv, opts || {}) }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty(NO_RUN),
    Rx.catchError(function () { return Rx.of(NO_RUN) }))
}

// { ok, value }: ok is false when the keyring could not be asked; a missing
// secret is ok with "". secret-tool lookup exits 1 both for "not found" and
// for errors.
function secretLookup(ports) {
  return run(ports, ["secret-tool", "lookup", "service", ports.secretService, "key", TOKEN_KEY]).pipe(
    Rx.map(function (r) {
      return { ok: r.code === 0 || r.code === 1, value: r.code === 0 ? String(r.stdout || "").trim().slice(0, MAX_TOKEN) : "" }
    }))
}

function secretStore(ports, value) {
  return run(ports, ["sh", "-c", "printf %s \"$KEF_NOW_SECRET\" | secret-tool store --label=\"$1\" service \"$3\" key \"$2\"",
    "kef-now", TOKEN_LABEL, TOKEN_KEY, ports.secretService], { env: { KEF_NOW_SECRET: value } }).pipe(
    Rx.map(function (r) { return r.code === 0 }))
}

function secretClear(ports) {
  return run(ports, ["secret-tool", "clear", "service", ports.secretService, "key", TOKEN_KEY]).pipe(
    Rx.map(function (r) { return r.code === 0 }))
}

// Before the keyring the token sat in a 0600 file: read once to move it into
// the keyring, then deleted. When the move fails, the file stays and its
// token is used.
function migrateToken(ports) {
  var path = legacyTokenPath(ports)
  return run(ports, ["cat", path]).pipe(Rx.mergeMap(function (r) {
    var old = r.code === 0 ? String(r.stdout || "").trim().slice(0, MAX_TOKEN) : ""
    if (old === "") return Rx.of(tokenLoaded(""))
    return secretStore(ports, old).pipe(Rx.mergeMap(function (ok) {
      if (!ok) {
        return Rx.of(line("error", "could not move the Music Assistant token into the keyring; left it in " + path),
          tokenLoaded(old))
      }
      return Rx.merge(
        Rx.of(line("info", "moved the Music Assistant token from " + path + " into the keyring"), tokenLoaded(old)),
        run(ports, ["rm", "-f", "--", path]).pipe(Rx.ignoreElements()))
    }))
  }))
}

function loadToken(ports) {
  return secretLookup(ports).pipe(Rx.mergeMap(function (r) {
    if (r.ok && r.value !== "") return Rx.of(tokenLoaded(r.value))
    var warn$ = r.ok ? Rx.EMPTY : Rx.of(line("warn", "keyring lookup failed; is a Secret Service (gnome-keyring) running?"))
    return Rx.concat(warn$, migrateToken(ports))
  }))
}

// ui/massTokenSet: "" removes the token.
function setToken(ports, token) {
  var value = String(token || "").trim().slice(0, MAX_TOKEN)
  return (value ? secretStore(ports, value) : secretClear(ports)).pipe(Rx.mergeMap(function (ok) {
    if (!ok) {
      return Rx.of(line("error", "could not " + (value ? "save" : "remove") + " the Music Assistant token in the keyring"),
        { type: E.MASS_KEYRING_FAILED })
    }
    return Rx.of(line("info", "Music Assistant token " + (value ? "saved in" : "removed from") + " the keyring"),
      tokenLoaded(value))
  }))
}

// A reply over 4 MiB is a failure. serverMs: MA's clock from the Date header
// (for Model.massClock), NaN when there is none.
function reply(res) {
  var text = String(res.text || "")
  var status = res.status || 0
  var serverMs = typeof res.dateMs === "number" && res.dateMs > 0 ? res.dateMs : NaN
  if (text.length > MAX_REPLY) return { ok: false, status: status, json: null, text: "response too large", serverMs: serverMs }
  var json = res.json === undefined ? null : res.json
  var parsed = text === "" || json !== null
  return { ok: !!res.ok && parsed, status: status, json: json, text: text, serverMs: serverMs }
}

function massRequest(ports, state, command, args) {
  var req = {
    method: "POST", url: state.settings.mass.url + "/api", timeoutMs: TIMEOUT_MS, maxBytes: MAX_REPLY,
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + state.mass.token },
    body: JSON.stringify({ command: command, args: args || {} })
  }
  return Rx.defer(function () { return ports.http(req) }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty(NO_ANSWER),
    Rx.catchError(function (err) { return Rx.of({ ok: false, status: 0, json: null, text: String(err), dateMs: 0 }) }),
    Rx.map(reply))
}

// MA's player for this speaker. Transport goes to its queue: after a pause,
// MA reports the AirPlay player and its queue as idle (docs/api/senders.md M1).
// `check`: the event is the answer to a check (it logs "Music Assistant check: …").
function massFind(ports, state, check) {
  var host = state.settings.host
  var chosen = state.settings.mass.player
  return massRequest(ports, state, "players/all", {}).pipe(Rx.mergeMap(function (res) {
    if (!res.ok) return Rx.of({ type: E.MASS_FAILED, status: res.status, text: res.text.slice(0, 200), check: !!check })
    var p = Model.massPickPlayer(res.json, host, chosen)
    function found(queue) {
      return {
        type: E.MASS_FOUND, players: res.json, player: p, queue: queue,
        serverMs: res.serverMs, at: ports.now(), check: !!check
      }
    }
    if (!p) return Rx.of(found(null))
    return massRequest(ports, state, "player_queues/get_active_queue", { player_id: p.id }).pipe(
      Rx.map(function (q) { return found(q.ok ? Model.massQueue(q.json) : null) }))
  }))
}

function isIdle(mass) {
  return mass.status === "" && mass.playerName === "" && mass.players.length === 0 && mass.player === null
}

// Today's massCheck.
function check(ports, state) {
  if (state.settings.mass.url === "" || state.mass.token === "")
    return isIdle(state.mass) ? Rx.EMPTY : Rx.of({ type: E.MASS_IDLE })
  if (state.settings.host === "" && state.settings.mass.player === "") return Rx.of({ type: E.MASS_NO_PLAYER })
  return Rx.concat(Rx.of({ type: E.MASS_CHECKING }), massFind(ports, state, true))
}

function massEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    function on(type) { return event$.pipe(Rx.filter(function (e) { return e.type === type })) }

    function checkKey(s) { return [s.settings.host, s.settings.mass.url, s.settings.mass.player, s.mass.token].join("\n") }
    var checks$ = Rx.merge(
      state$.pipe(Rx.distinctUntilChanged(function (a, b) { return checkKey(a) === checkKey(b) })),
      on(E.UI_MASS_CHECK).pipe(Rx.withLatestFrom(state$), Rx.map(function (pair) { return pair[1] }))
    ).pipe(Rx.map(function (s) { return { kind: "check", state: s } }))

    var every$ = state$.pipe(
      Rx.map(sel.massWatch),
      Rx.distinctUntilChanged(),
      Rx.switchMap(function (watch) { return watch ? Rx.interval(POLL_MS, scheduler) : Rx.EMPTY }))
    var afterTrack$ = state$.pipe(
      Rx.map(function (s) { return trackText(s.speaker) }),
      Rx.distinctUntilChanged(),
      Rx.skip(1),
      Rx.switchMap(function () { return Rx.timer(AFTER_TRACK_MS, scheduler) }))
    var afterSeek$ = on(E.MASS_SEEK_SENT).pipe(Rx.switchMap(function () { return Rx.timer(AFTER_SEEK_MS, scheduler) }))
    // Filtered before the switchMap: a poll that does not run must not
    // cancel a check in flight.
    var polls$ = Rx.merge(every$, afterTrack$, afterSeek$).pipe(
      Rx.withLatestFrom(state$),
      Rx.filter(function (pair) { return sel.massWatch(pair[1]) }),
      Rx.map(function (pair) { return { kind: "poll", state: pair[1] } }))

    // Transport asks for MA's state now (effects/transport.js): a find like
    // a poll, in the same switchMap, so only the newest find sets the status.
    var refresh$ = on(E.MASS_REFRESH_WANTED).pipe(
      Rx.withLatestFrom(state$),
      Rx.filter(function (pair) { return sel.massConfigured(pair[1]) }),
      Rx.map(function (pair) { return { kind: "poll", state: pair[1] } }))

    var finds$ = Rx.merge(checks$, polls$, refresh$).pipe(Rx.switchMap(function (req) {
      return req.kind === "check" ? check(ports, req.state) : massFind(ports, req.state, false)
    }))

    var tokenSets$ = on(E.UI_MASS_TOKEN_SET).pipe(Rx.concatMap(function (e) { return setToken(ports, e.token) }))

    return Rx.merge(loadToken(ports), tokenSets$, finds$)
  })
}

module.exports = {
  massEffect: massEffect, massRequest: massRequest, massFind: massFind,
  TIMEOUT_MS: TIMEOUT_MS, POLL_MS: POLL_MS, AFTER_TRACK_MS: AFTER_TRACK_MS, AFTER_SEEK_MS: AFTER_SEEK_MS
}
