// What calibration needs from outside the speaker: the sound devices and the
// files (bin/kef-now-measure reads them), and calibration.json, which keeps
// the last measurement and, during a run, the user's EQ to put back.
var Rx = require("rxjs")
var E = require("../events.js").E
var tuneSlice = require("../slices/tune.js")
var eqSlice = require("../slices/eq.js")
var chartText = require("../tune/view.js").chartText

var ANSWER_MS = 20000
// While the window is open: a mic that is plugged in, or an effects app that
// is started or quit, shows by itself.
var LOOK_EVERY_MS = 10000
var SAVE_TIMEOUT_MS = 5000

// Runs the helper → one answer. A helper that dies or says nothing is an
// answer that is not ok.
function helper(ports, scheduler, args, timeoutMs, stdin) {
  return Rx.defer(function () { return ports.run(["python3", "-I", ports.paths.measureHelper].concat(args), typeof stdin === "string" ? { stdin: stdin } : {}) }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty({ code: -1, stdout: "" }),
    Rx.timeout({ first: timeoutMs || ANSWER_MS, scheduler: scheduler, with: function () { return Rx.of({ code: -2, stdout: "" }) } }),
    Rx.map(function (r) {
      var a = null
      try { a = JSON.parse(String(r.stdout || "").trim().split("\n").pop()) } catch (e) { a = null }
      if (a && typeof a === "object") return a
      return { ok: false, error: r.code === -2 ? "timeout" : "helper", text: "kef-now-measure " + args[0] + " exited with " + r.code }
    }))
}

function devices(ports, scheduler) { return helper(ports, scheduler, ["devices"]) }

function tuneFilesEffect(event$, state$, ports, scheduler) {
  function on(type) {
    return event$.pipe(Rx.filter(function (e) { return e.type === type }), Rx.withLatestFrom(state$))
  }
  // With the window: the devices, and once the calibration file in use (it
  // may be gone).
  var opened$ = on(E.UI_EQ_OPEN).pipe(Rx.mergeMap(function (pair) {
    var s = pair[1]
    if (s.tune.run) return Rx.EMPTY
    var out = [{ type: E.UI_TUNE_DEVICES }]
    if (s.settings.calibration.file !== "" && !s.tune.cal.info) out.push({ type: E.UI_TUNE_CAL_FILE, path: s.settings.calibration.file })
    return Rx.from(out)
  }))
  var devices$ = on(E.UI_TUNE_DEVICES).pipe(
    Rx.switchMap(function () { return devices(ports, scheduler) }),
    Rx.map(function (a) { return { type: E.TUNE_DEVICES, answer: a } }))
  var watch$ = state$.pipe(
    Rx.map(function (s) { return s.eq.open && s.tune.run === null }),
    Rx.distinctUntilChanged(),
    Rx.switchMap(function (open) {
      return open ? Rx.interval(LOOK_EVERY_MS, scheduler).pipe(Rx.exhaustMap(function () { return devices(ports, scheduler) })) : Rx.EMPTY
    }),
    Rx.map(function (a) { return { type: E.TUNE_DEVICES, answer: a } }))
  var cal$ = on(E.UI_TUNE_CAL_FILE).pipe(Rx.switchMap(function (pair) {
    var path = String(pair[0].path || "").trim()
    if (path === "") return Rx.of({ type: E.UI_SETTINGS_CHANGED, patch: { calibration: { file: "" } } })
    return helper(ports, scheduler, ["cal", "--keep-in", ports.paths.config + "/mic", "--", path]).pipe(Rx.mergeMap(function (a) {
      var done = { type: E.TUNE_CAL_FILE, answer: a }
      if (!a.ok || a.path === pair[1].settings.calibration.file) return Rx.of(done)
      return Rx.of(done, { type: E.UI_SETTINGS_CHANGED, patch: { calibration: { file: a.path } } })
    }))
  }))
  var target$ = on(E.UI_TUNE_TARGET_FILE).pipe(Rx.switchMap(function (pair) {
    return helper(ports, scheduler, ["target", "--", String(pair[0].path || "").trim()]).pipe(Rx.mergeMap(function (a) {
      var done = { type: E.TUNE_TARGET_FILE, answer: a }
      return a.ok ? Rx.of(done, { type: E.UI_SETTINGS_CHANGED, patch: { calibration: { target: "file" } } }) : Rx.of(done)
    }))
  }))
  var save$ = state$.pipe(
    Rx.filter(function (s) { return s.tune.loaded }),
    Rx.distinctUntilChanged(function (a, b) {
      return a.tune.session === b.tune.session && a.tune.restore === b.tune.restore && a.tune.ownTarget === b.tune.ownTarget
    }),
    Rx.skip(1),
    Rx.concatMap(function (s) {
      return ports.saveTune(tuneSlice.toFileText(s.tune)).pipe(
        Rx.take(1), Rx.timeout({ first: SAVE_TIMEOUT_MS, scheduler: scheduler, with: function () { return Rx.of(false) } }),
        Rx.mergeMap(function (ok) {
          return ok ? Rx.EMPTY : Rx.of({ type: E.LOG_LINE, level: "error", text: "the calibration could not be saved" })
        }))
    }))
  var copy$ = on(E.UI_TUNE_COPY).pipe(
    Rx.mergeMap(function (pair) { return ports.run(["wl-copy"], { stdin: chartText(pair[1], eqSlice.shown(pair[1].eq)) }).pipe(Rx.take(1)) }),
    Rx.mergeMap(function (r) {
      return r.code === 0 ? Rx.EMPTY : Rx.of({ type: E.LOG_LINE, level: "warn", text: "wl-copy failed (exit " + r.code + ")" })
    }))
  var export$ = on(E.UI_TUNE_EXPORT).pipe(Rx.mergeMap(function (pair) {
    var u = pair[1].tune
    if (u.run) return Rx.EMPTY
    if (!u.session) return Rx.of({ type: E.TUNE_FILE, what: "export", answer: { ok: false, error: "notMeasurement", text: "" } })
    return helper(ports, scheduler, ["write", "--", String(pair[0].path || "").trim()], 0, tuneSlice.toExportText(u)).pipe(
      Rx.map(function (a) { return { type: E.TUNE_FILE, what: "export", answer: a } }))
  }))
  // The measurement that is replaced stays next to it, once.
  var import$ = on(E.UI_TUNE_IMPORT).pipe(Rx.mergeMap(function (pair) {
    if (pair[1].tune.run) return Rx.EMPTY
    var mine = ports.paths.state + "/calibration"
    return helper(ports, scheduler, ["read", "--", String(pair[0].path || "").trim()]).pipe(Rx.mergeMap(function (a) {
      var done = { type: E.TUNE_FILE, what: "import", answer: a, file: a.ok ? a.file : null }
      if (!a.ok || !pair[1].tune.session) return Rx.of(done)
      return ports.run(["cp", "--", mine + ".json", mine + ".before-import.json"], {}).pipe(Rx.take(1), Rx.map(function () { return done }))
    }))
  }))
  var forget$ = on(E.UI_TUNE_DELETE_ALL).pipe(
    Rx.filter(function (pair) { return !pair[1].tune.run }),
    Rx.mergeMap(function () { return helper(ports, scheduler, ["forget"]) }),
    Rx.map(function (a) {
      return { type: E.LOG_LINE, level: a.ok ? "info" : "error", text: a.ok ? "the measurement is deleted, and " + a.deleted + " recordings" : "recordings not deleted: " + a.text }
    }))
  return Rx.merge(export$, import$, forget$, opened$, devices$, watch$, cal$, target$, save$, copy$)
}

module.exports = { tuneFilesEffect: tuneFilesEffect, helper: helper, devices: devices }
