// Roon (today's Service.qml Roon section). Roon's API is a websocket, which
// the shell cannot open, so bin/kef-now-roon (Python) talks to the Core and
// to us in JSON lines. QML reads its lines (roon/line) and its exit
// (roon/exited); this effect starts and stops it through ports.roon.
//
// The helper runs while Roon is wanted (settings read and Roon on). When it
// exits while wanted, it starts again 3000 ms later; an address change stops
// it and starts it again 3000 ms later with the new address.
//
// For Task 8 (transport, mute, seek):
//   roonSend(ports, state, event$, scheduler, cmd) → Observable<{ ok, status }>
//     writes cmd with a new id as one JSON line; one reply: the helper's
//     roon/result with that id, else { ok:false, status:"no answer" } after
//     4000 ms; { ok:false, status:"helper not running" } when it is not running.
var Rx = require("rxjs")
var E = require("../events.js").E
var sel = require("../selectors.js")
var roonSlice = require("../slices/roon.js")

var RESTART_MS = 3000
var ANSWER_MS = 4000
var MAX_STATUS = 300

// Ids of roonSend commands: unique in this process.
var nextId = 1

// The helper runs (as far as the state knows): started, and not exited or stopped.
function roonRunning(state) { return state.roon.status !== "off" && state.roon.status !== "failed" }

function roonSend(ports, state, event$, scheduler, cmd) {
  return Rx.defer(function () {
    if (!roonRunning(state)) return Rx.of({ ok: false, status: "helper not running" })
    var id = nextId++
    return new Rx.Observable(function (out) {
      // Listen first: the answer may come back while the line is written.
      var sub = Rx.merge(
        event$.pipe(
          Rx.filter(function (e) { return e.type === E.ROON_RESULT && e.id === id }),
          Rx.map(function (e) { return { ok: !!e.ok, status: e.status } })),
        // A command the helper never answers must not hang its fallback.
        Rx.timer(ANSWER_MS, scheduler).pipe(Rx.map(function () { return { ok: false, status: "no answer" } }))
      ).pipe(Rx.take(1)).subscribe(out)
      ports.roon.write(JSON.stringify(Object.assign({}, cmd, { id: id })) + "\n")
      return sub
    })
  })
}

function roonEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    var running = false
    var startedAddress = ""

    function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }

    // Today's roonApply.
    function apply(s) {
      if (roonSlice.wanted(s)) {
        if (running) return Rx.EMPTY
        running = true
        startedAddress = s.settings.roon.address
        var argv = ["python3", "-I", ports.paths.roonHelper]
        if (startedAddress !== "") argv.push("--address", startedAddress)
        ports.roon.start(argv)
        return Rx.of({ type: E.ROON_STARTING })
      }
      var was = running
      running = false
      if (was) ports.roon.stop()
      return was || s.roon.status !== "off" ? Rx.of({ type: E.ROON_STOPPED }) : Rx.EMPTY
    }

    var wanted$ = state$.pipe(
      Rx.map(roonSlice.wanted),
      Rx.distinctUntilChanged(),
      Rx.map(function () { return "now" }))
    var addressChanged$ = state$.pipe(
      Rx.filter(function (s) { return running && s.settings.roon.address !== startedAddress }),
      Rx.tap(function () { running = false; ports.roon.stop() }),
      Rx.map(function () { return "later" }))
    var exited$ = event$.pipe(
      Rx.filter(function (e) { return e.type === E.ROON_EXITED }),
      Rx.tap(function () { running = false }),
      Rx.withLatestFrom(state$),
      Rx.filter(function (pair) { return roonSlice.wanted(pair[1]) }),
      Rx.map(function () { return "later" }))
    // A new trigger drops the restart that waits.
    var control$ = Rx.merge(wanted$, addressChanged$, exited$).pipe(Rx.switchMap(function (when) {
      return when === "now" ? now(apply) : Rx.timer(RESTART_MS, scheduler).pipe(Rx.mergeMap(function () { return now(apply) }))
    }))

    var results$ = event$.pipe(
      Rx.filter(function (e) { return e.type === E.ROON_LINE && !!e.event && e.event.event === "result" }),
      Rx.map(function (e) {
        return { type: E.ROON_RESULT, id: e.event.id, ok: !!e.event.ok, status: String(e.event.status || "").slice(0, MAX_STATUS) }
      }))

    // Another zone is the speaker's (the speaker's name or the chosen zone
    // changed): take its position. Changes from roon/line take it themselves.
    var zonePicked$ = state$.pipe(
      Rx.map(function (s) {
        var z = sel.roonZone(s)
        return { why: s.speaker.deviceName + "\n" + s.settings.roon.zone, id: z ? String(z.id) : "" }
      }),
      Rx.pairwise(),
      Rx.filter(function (p) { return p[0].why !== p[1].why && p[0].id !== p[1].id && p[1].id !== "" }),
      Rx.map(function () { return { type: E.ROON_ZONE_PICKED, at: ports.now() } }))

    return Rx.merge(control$, results$, zonePicked$)
  })
}

module.exports = {
  roonEffect: roonEffect, roonSend: roonSend, roonRunning: roonRunning,
  RESTART_MS: RESTART_MS, ANSWER_MS: ANSWER_MS
}
