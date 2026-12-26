// Quiet PC fans while a calibration runs (bin/kef-now-fans). effects/tune.js
// calls hold() before the first sweep and release() at the end, also of a run
// that stops early. The helper gives the fans back as soon as its process is
// stopped; the effect here then asks how that went, and says so.
// Nothing about the fans ever stops a calibration.
var Rx = require("rxjs")
var E = require("../events.js").E
var view = require("../tune/fans-view.js")

// Up to a minute for the fans of the run before, and 20 s to settle.
var HOLD_WAIT_MS = 100000
var RESULT_WAIT_MS = 100000
var LIST_WAIT_MS = 5000
var LIST_EVERY_MS = 3000

function log(level, text) { return { type: E.LOG_LINE, level: level, text: "fans: " + text } }
function parse(text) {
  try { var v = JSON.parse(text); return v && typeof v === "object" ? v : null } catch (e) { return null }
}

// What the helper is asked for: ["nct6797:3=0"], or [] for nothing.
function wanted(fans) {
  if (!fans.quiet) return []
  return Object.keys(fans.chosen).filter(function (id) { return fans.chosen[id].mode !== "keep" })
    .map(function (id) { return id + "=" + (fans.chosen[id].mode === "off" ? 0 : fans.chosen[id].percent) })
}

// Slows them down → events; completes when they are quiet, or will not be.
// The helper runs on in c.fans until release(c).
function hold(c, ports, scheduler, args) {
  if (args.length === 0 || !ports.paths.fansHelper) return Rx.EMPTY
  return new Rx.Observable(function (out) {
    var fans = c.fans = { held: false, early: "", sub: null }
    var open = true
    var timer = null
    function done() { if (open) { open = false; if (timer) timer.unsubscribe(); out.complete() } }
    function problem(error) {
      if (!open) return
      if (!fans.held) out.next({ type: E.FANS_PROBLEM, error: error })
      out.next(log("warn", "not quiet: " + error))
      done()
    }
    out.next(log("info", "asking for " + args.join(", ")))
    fans.sub = ports.lines(["python3", "-I", ports.paths.fansHelper, "quiet"].concat(args)).subscribe(function (x) {
      var v = x.line === undefined ? null : parse(x.line)
      if (x.line === undefined) problem("helper")
      else if (!v) return
      else if (Array.isArray(v.held)) {
        fans.held = true
        if (open) out.next({ type: E.FANS_HELD, ids: v.held })
      } else if (v.ready) done()
      else if (v.early) { fans.early = String(v.early); problem(fans.early) }
      else if (v.error) problem(String(v.error))
    })
    timer = Rx.timer(HOLD_WAIT_MS, scheduler).subscribe(function () { problem("timeout") })
    // The run was stopped here: the helper is release()'s to stop.
    return function () { open = false; timer.unsubscribe() }
  })
}

function release(c) {
  return Rx.defer(function () {
    var fans = c.fans
    if (!fans) return Rx.EMPTY
    c.fans = null
    fans.sub.unsubscribe()
    return fans.held ? Rx.of({ type: E.FANS_RELEASED, early: fans.early }) : Rx.EMPTY
  })
}

function fansEffect(event$, state$, ports, scheduler) {
  var helper = ports.paths.fansHelper
  if (!helper) return Rx.EMPTY
  function ask(what, ms) {
    return ports.run(["python3", "-I", helper, what], {}).pipe(
      Rx.timeout({ first: ms, scheduler: scheduler, with: function () { return Rx.of({ code: -2, stdout: "" }) } }),
      Rx.map(function (r) { return parse(r.stdout) }))
  }
  var back$ = event$.pipe(
    Rx.filter(function (e) { return e.type === E.FANS_RELEASED }),
    Rx.mergeMap(function () { return ask("result", RESULT_WAIT_MS) }),
    Rx.withLatestFrom(state$),
    Rx.mergeMap(function (pair) {
      var r = pair[0] || { ok: false }
      var e = { type: E.FANS_RESTORED, ok: r.ok === true, slow: r.slow || [], full: r.full || [] }
      ports.notify(view.notice(pair[1], e))
      return Rx.of(e, log(e.ok ? "info" : "error", e.ok ? "automatic again, at their speed" : "not all back: " + JSON.stringify(r)))
    }))
  // Their speeds, while the EQ window shows them (not during a run).
  var list$ = state$.pipe(
    Rx.map(function (s) { return s.eq.open && s.tune.run === null }),
    Rx.distinctUntilChanged(),
    Rx.switchMap(function (open) { return open ? Rx.timer(0, LIST_EVERY_MS, scheduler) : Rx.EMPTY }),
    Rx.exhaustMap(function () { return ask("list", LIST_WAIT_MS) }),
    Rx.filter(function (answer) { return answer !== null }),
    Rx.map(function (answer) { return { type: E.FANS_LISTED, answer: answer } }))
  return Rx.merge(back$, list$)
}

module.exports = { fansEffect: fansEffect, hold: hold, release: release, wanted: wanted }
