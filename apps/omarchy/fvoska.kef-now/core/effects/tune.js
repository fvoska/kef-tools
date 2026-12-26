// Calibration: one command, no one needed in the room.
//
//   ready      mic, output, speaker on and on the PC's input, its EQ read
//   level      quiet sweeps until the level is right; what is wrong shows now,
//              while the user is still there
//   countdown  time to leave
//   sweep      core/tune/plan.js: each EQ state, left and right
//   verify     the suggestion is swept; what the prediction missed corrects the
//              model for the next round
//   finish     the EQ that measured best stays on (it can be the user's own)
//              and is saved as a profile
//
// ui/tuneMeasure only sweeps the EQ as it is now.
//
// The user's EQ goes back after a failure, a cancel or a closed window. While
// test settings may be on the speaker, tune.restore has the user's EQ (saved
// in calibration.json); if it could not be put back, or the shell died, it is
// put back at the next connection, but only if a test setting is still on.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var controls = require("../eq/controls.js")
var eqProfile = require("../eq/profile.js")
var curves = require("../tune/curves.js")
var fit = require("../tune/fit.js")
var plan = require("../tune/plan.js")
var session = require("../tune/session.js")
var errorText = require("../tune/view.js").errorText
var eq = require("./eq.js")
var files = require("./tune-files.js")
var write = require("./writes.js").write
var makeProfile = require("./profiles.js").make

var INPUT_WAIT_MS = 20000
var SWEEP_GRACE_MS = 30000
var MAX_LEVEL_SWEEPS = 6
// A write that was cut off may still land: wait before the user's EQ goes back.
var RESTORE_AFTER_MS = 500
var RESTORE_WAITS_S = [1, 3, 10]
var KEEP_AWAKE = ["systemd-inhibit", "--what=idle:sleep", "--who=KEF Now", "--why=Measuring the room", "sleep", "3600"]
// Trying again does not help these.
var FINAL = ["noNumpy", "noTools", "file", "rate", "helper"]

function pad(n) { return (n < 10 ? "0" : "") + n }
function stamp(ms) {
  var d = new Date(ms)
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes())
}

function t(key, args) { return { key: key, args: args || [] } }
function log(level, text) { return Rx.of({ type: E.LOG_LINE, level: level, text: "calibration: " + text }) }
function progress(run) { return Rx.of({ type: E.TUNE_PROGRESS, run: run }) }
function fail(error, text, more) {
  return Rx.throwError(function () { return { failure: Object.assign({ error: error, text: text || "" }, more) } })
}
function levelsText(levels) { return Object.keys(levels).map(function (k) { return k + " " + levels[k] }).join(", ") }
function db1(v) { return (Math.round(v * 10) / 10).toFixed(1) }

// The chosen device, or the first that looks right.
function pick(list, chosen) {
  return list.filter(function (d) { return chosen !== "" ? d.name === chosen : d.match })[0] || null
}

function tuneEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    // The run that is on: { kind, a, touched, stopping, original, … }, or null.
    var run = null

    function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }
    function wait(ms) { return Rx.timer(ms, scheduler).pipe(Rx.ignoreElements()) }
    function then(fn) { return Rx.defer(function () { return fn() || Rx.EMPTY }) }

    // ---------------------------------------------------------- the EQ

    // The EQ gets `values`, and time to settle.
    function put(c, values) {
      function attempt(i) {
        return now(function (s) { return eq.writeEq(ports, s, values, scheduler) }).pipe(Rx.mergeMap(function (r) {
          if (r.ok) { c.profile = r.profile; return wait(c.a.eqSettleMs) }
          var next = c.a.retryWaitsSeconds[i]
          if (next === undefined) return fail("eq", r.text)
          return Rx.concat(log("warn", "the EQ was not set (" + r.text + "); again in " + next + " s"),
            progress({ retry: i + 1 }), wait(next * 1000), attempt(i + 1))
        }))
      }
      return then(function () { c.touched = true; return Rx.concat(attempt(0), progress({ retry: 0 })) })
    }

    // Puts the user's EQ back → events; done(ok) says how it went.
    function putBack(values, done) {
      function attempt(i) {
        return now(function (s) { return eq.writeEq(ports, s, values, scheduler) }).pipe(Rx.mergeMap(function (r) {
          if (r.ok) { done(true); return Rx.of({ type: E.EQ_READ, profile: r.profile }) }
          if (i >= RESTORE_WAITS_S.length) { done(false); return log("error", "your EQ could not be put back: " + r.text) }
          return Rx.concat(wait(RESTORE_WAITS_S[i] * 1000), attempt(i + 1))
        }))
      }
      return Rx.concat(wait(RESTORE_AFTER_MS), attempt(0))
    }

    // ---------------------------------------------------------- sweeps

    // One sweep → the helper's answer.
    function listen(c, channel, level, label) {
      var args = ["sweep", "--source", c.mic.name, "--sink", c.output.name, "--channel", channel, "--level=" + level, "--label", label]
      if (c.calFile !== "") args.push("--cal", c.calFile)
      return files.helper(ports, scheduler, args, (c.a.sweepSeconds + c.a.sweepTailSeconds) * 1000 + SWEEP_GRACE_MS)
    }

    function heardText(r) {
      return r.ok ? r.snrDb + " dB over the background, peak " + r.peakDb + " dB" : r.error + (r.text ? " (" + r.text + ")" : "")
    }

    // A sweep that counts: again after a wait while it is noisy or failed.
    function record(c, channel, label, take) {
      function attempt(i) {
        return listen(c, channel, c.level, label).pipe(Rx.mergeMap(function (r) {
          var noisy = r.ok && r.snrDb !== null && r.snrDb < c.a.sweepMinSnrDb
          var line = log(r.ok && !noisy ? "info" : "warn", label + " " + channel + ": " + heardText(r))
          if (r.ok && !noisy) {
            return Rx.concat(line, now(function (s) {
              // The volume is part of the measurement; someone changed it.
              if (s.speaker.volume !== c.volume || s.speaker.muted) return fail("volume")
              take(r)
              c.step++
              return progress({ step: c.step, retry: 0 })
            }))
          }
          var next = c.a.retryWaitsSeconds[i]
          if (next === undefined || FINAL.indexOf(r.error) >= 0) return Rx.concat(line, fail(noisy ? "noisy" : r.error, r.text, { snrDb: r.snrDb }))
          return Rx.concat(line, progress({ retry: i + 1 }), wait(next * 1000), attempt(i + 1))
        }))
      }
      return Rx.concat(progress({ channel: channel }), attempt(0))
    }

    // Both channels of the EQ as it is → take(the average).
    function response(c, label, take) {
      var heard = []
      return Rx.concat(
        Rx.concat.apply(null, plan.CHANNELS.map(function (channel) {
          return record(c, channel, label, function (r) { heard.push(r.db) })
        })),
        then(function () { take(curves.average(heard)) }))
    }

    // ---------------------------------------------------------- the parts

    function ready(c) {
      var find = files.devices(ports, scheduler).pipe(Rx.mergeMap(function (answer) {
        var found = Rx.of({ type: E.TUNE_DEVICES, answer: answer })
        if (!answer.ok) return Rx.concat(found, fail(answer.error, answer.text))
        if (answer.numpy === false) return Rx.concat(found, fail("noNumpy"))
        c.mic = pick(answer.sources || [], c.wanted.mic)
        c.output = pick(answer.sinks || [], c.wanted.output)
        if (!c.mic) return Rx.concat(found, fail("noMic"))
        if (!c.output) return Rx.concat(found, fail("noOutput"))
        return Rx.concat(found, log("info", "mic " + c.mic.label + ", output " + c.output.label
          + ", calibration file " + (c.calFile || "none")))
      }))
      var input = now(function (s) {
        if (!sel.connected(s)) return fail("offline")
        var kind = Model.sourceKind(s.speaker.source)
        if (!sel.standby(s) && kind !== "network" && kind !== "bluetooth") return Rx.EMPTY
        var wanted = c.a.sweepInput
        return Rx.concat(
          log("info", "selecting the input " + wanted),
          write(s, ports, Model.paths.physicalSource, "value", Model.sourceEnvelope(wanted), false),
          state$.pipe(
            Rx.filter(function (x) { return x.speaker.source === wanted && !sel.standby(x) }),
            Rx.take(1), Rx.map(function () { return true }),
            Rx.timeout({ first: INPUT_WAIT_MS, scheduler: scheduler, with: function () { return Rx.of(false) } }),
            Rx.mergeMap(function (ok) { return ok ? wait(c.a.inputSettleMs) : fail("input", wanted) })))
      })
      var eqNow = now(function (s) {
        if (s.speaker.muted) return fail("muted")
        return eq.readEq(ports, s).pipe(Rx.mergeMap(function (r) {
          if (!r.ok) return fail("eq", r.text)
          c.original = r.profile.values
          c.profile = r.profile
          c.volume = s.speaker.volume
          c.input = s.speaker.source
          return Rx.of({ type: E.EQ_READ, profile: r.profile })
        }))
      })
      return Rx.concat(find, input, eqNow)
    }

    // Sets c.level.
    function level(c) {
      function attempt(n, at) {
        return Rx.concat(progress({ phase: "level", step: n }), listen(c, "left", at, "level").pipe(Rx.mergeMap(function (r) {
          var line = log("info", "level " + at + " dB: " + heardText(r))
          if (FINAL.indexOf(r.error) >= 0) return Rx.concat(line, fail(r.error, r.text))
          var next = plan.nextLevel(at, r, c.a)
          if (next !== at && n < MAX_LEVEL_SWEEPS) return Rx.concat(line, attempt(n + 1, next))
          if (!r.ok) return Rx.concat(line, fail(r.error, r.text))
          if (r.snrDb !== null && r.snrDb < c.a.sweepMinSnrDb + 5) return Rx.concat(line, fail("quiet", "", { snrDb: r.snrDb }))
          c.level = at
          return line
        })))
      }
      var right = then(function () {
        return listen(c, "right", c.level, "level").pipe(Rx.mergeMap(function (r) {
          var line = log("info", "level " + c.level + " dB, right: " + heardText(r))
          return r.ok ? line : Rx.concat(line, fail(r.error === "notHeard" || r.error === "silent" ? "noRight" : r.error, r.text))
        }))
      })
      return Rx.concat(attempt(1, c.a.sweepLevelsDb.first), right)
    }

    function countdown(c) {
      var ticks = []
      for (var left = Math.round(c.a.leaveSeconds); left > 0; left--) ticks.push(progress({ phase: "countdown", left: left }), wait(1000))
      return Rx.concat.apply(null, ticks).pipe(
        Rx.takeUntil(event$.pipe(Rx.filter(function (e) { return e.type === E.UI_TUNE_GO }))))
    }

    function fixedOf(values) {
      var tuned = controls.onlyTuned(values)
      var out = {}
      for (var k in values) if (!(k in tuned)) out[k] = values[k]
      return out
    }

    function newSession(c, state) {
      var target = session.target(state)
      return {
        at: ports.now(), name: state.speaker.deviceName, input: c.input, volume: c.volume, level: c.level,
        cal: state.tune.cal.info ? String(state.tune.cal.info.name || "") : "",
        target: { id: target.id, name: target.name }, original: c.original, fixed: fixedOf(c.original),
        positions: [], moved: 0, results: [], best: -1
      }
    }

    function sweeps(c) {
      var list = plan.states(c.a.testLevels, c.original)
      var position = { name: "main", neutral: null, before: null, effects: {}, correction: null }
      var again = null
      c.step = 0
      function one(state) {
        var label = state.kind === "axis" ? state.axis + " " + state.level : state.kind
        return Rx.concat(
          progress({ phase: "sweep", what: { kind: state.kind, axis: state.axis || "", level: state.level === undefined ? null : state.level } }),
          put(c, state.kind === "before" ? controls.onlyTuned(c.original) : plan.valuesFor(state, c.original)),
          response(c, label, function (db) {
            if (state.kind === "before") position.before = db
            else if (state.kind === "neutral") position.neutral = db
            else if (state.kind === "again") again = db
            else (position.effects[state.axis] = position.effects[state.axis] || []).push({ level: state.level, db: curves.subtract(db, position.neutral) })
          }))
      }
      var restore = {
        values: controls.onlyTuned(c.original),
        tests: list.filter(function (x) { return x.kind !== "before" }).map(function (x) { return plan.valuesFor(x, c.original) })
      }
      c.restore = restore
      return Rx.concat(
        Rx.of({ type: E.TUNE_RESTORE, restore: restore }),
        progress({ step: 0, total: (list.length + 1) * plan.CHANNELS.length, left: 0 }),
        Rx.concat.apply(null, list.map(one)),
        now(function (s) {
          var x = newSession(c, s)
          x.positions = [position]
          x.moved = Math.round(curves.distance(position.neutral, again, session.range(s)) * 100) / 100
          if (position.before) x.results.push(result(s, fit.levelsOf(c.original), position.before, null, "before"))
          x.results.push(result(s, list.filter(function (y) { return y.kind === "neutral" })[0].levels, position.neutral, null, "neutral"))
          c.session = x
          return Rx.concat(
            log(x.moved > c.a.movedWarnDb ? "warn" : "info", "first and last neutral sweep differ by " + x.moved + " dB"),
            Rx.of({ type: E.TUNE_SESSION, session: x }))
        }))
    }

    function result(state, levels, db, predicted, kind) {
      return { kind: kind, levels: levels, db: db, predicted: predicted,
        rms: Math.round(session.score(state, db, session.target(state).db).rms * 100) / 100 }
    }
    function bestOf(results) {
      return results.reduce(function (best, r, i) { return best < 0 || r.rms < results[best].rms ? i : best }, -1)
    }

    // Suggest, sweep, correct the model, again.
    function verify(c) {
      function round(n) {
        return now(function (s) {
          var x = c.session
          var best = x.results[bestOf(x.results)]
          var suggestion = fit.suggest(x.positions, {
            target: session.target(s).db, range: c.a.fitRangeHz, cap: c.a.fitDipCapDb, within: c.a.fitSimplerWithinDb,
            ranges: Object.assign({}, c.a.eqRanges, s.eq.ranges)
          })
          var line = log("info", "suggestion " + n + ": " + levelsText(suggestion.levels) + "; predicted error " + db1(suggestion.rms)
            + " dB, best measured " + db1(best.rms) + " dB")
          var tried = x.results.some(function (r) { return fit.sameLevels(r.levels, suggestion.levels) })
          if (tried || suggestion.rms > best.rms - c.a.fitSimplerWithinDb) return line
          var values = fit.valuesOf(suggestion.levels)
          var predicted = fit.predict(x.positions[0], suggestion.levels)
          c.restore = { values: c.restore.values, tests: c.restore.tests.concat([values]) }
          return Rx.concat(
            line,
            Rx.of({ type: E.TUNE_RESTORE, restore: c.restore }),
            progress({ phase: "verify", round: n, step: c.step, total: c.step + plan.CHANNELS.length,
              what: { kind: "suggestion", axis: "", level: null } }),
            put(c, values),
            response(c, "suggestion " + n, function (db) {
              var p = Object.assign({}, x.positions[0], { correction: null })
              p.correction = { db: curves.smooth(curves.subtract(db, fit.predict(p, suggestion.levels)), 6), levels: suggestion.levels }
              c.session = Object.assign({}, x, {
                positions: [p], results: x.results.concat([result(s, suggestion.levels, db, predicted, "suggestion")])
              })
            }),
            then(function () {
              var r = c.session.results[c.session.results.length - 1]
              return Rx.concat(log("info", "measured error " + db1(r.rms) + " dB"), n <= c.a.refineRounds ? round(n + 1) : Rx.EMPTY)
            }))
        })
      }
      return round(1)
    }

    function finish(c) {
      return then(function () {
        var x = c.session
        var best = bestOf(x.results)
        x = c.session = Object.assign({}, x, { best: best })
        var won = x.results[best]
        // A mode that stays off keeps the user's amount.
        var values = Object.assign({}, controls.onlyTuned(c.original), won.kind === "before" ? {} : fit.valuesOf(won.levels))
        return Rx.concat(
          put(c, values),
          then(function () {
            return Rx.of(
              { type: E.TUNE_SESSION, session: x }, { type: E.TUNE_RESTORE, restore: null }, { type: E.EQ_READ, profile: c.profile },
              { type: E.LOG_LINE, level: "info", text: "calibration: done, " + levelsText(won.levels) + "; error " + db1(x.results[0].rms)
                + " -> " + db1(won.rms) + " dB" })
          }),
          now(function (s) {
            ports.notify({ title: t("tune.doneTitle"), body: won.kind === "before" ? t("tune.doneSame", [db1(won.rms)])
              : t("tune.doneBody", [db1(x.results[0].rms), db1(won.rms)]) })
            if (won.kind === "before") return Rx.EMPTY
            return Rx.of({ type: E.PROFILE_ADDED,
              profile: makeProfile(s, "Calibrated " + stamp(ports.now()), c.profile.values, ports.now()) })
          }))
      })
    }

    // Only the EQ as it is: one response.
    function measureNow(c) {
      return Rx.concat(
        progress({ phase: "sweep", step: 0, total: plan.CHANNELS.length, what: { kind: "now", axis: "", level: null } }),
        response(c, "now", function (db) { c.db = db }),
        now(function (s) {
          var old = s.tune.session
          var x = old && session.sameFixed(old, c.original) && old.volume === c.volume ? old : null
          var levels = fit.levelsOf(c.original)
          if (!x) {
            x = newSession(c, s)
            x.positions = [{ name: "main", neutral: c.db, before: null, effects: {}, correction: null }]
          }
          var known = Object.keys(x.positions[0].effects).length > 0
          var r = result(s, levels, c.db, known ? fit.predict(x.positions[0], levels) : null, "now")
          return Rx.of({ type: E.TUNE_SESSION, session: Object.assign({}, x, { results: x.results.concat([r]).slice(-30) }) })
        }))
    }

    // ---------------------------------------------------------- the run

    function start(kind, s) {
      var c = run = {
        kind: kind, a: s.assumptions.values, wanted: s.settings.calibration, calFile: s.settings.calibration.file,
        touched: false, stopping: false, step: 0, level: 0
      }
      // Each part starts when the one before is done: it needs what that found.
      var parts = (kind === "calibrate" ? [ready, level, countdown, sweeps, verify, finish] : [ready, level, measureNow])
        .map(function (part) { return then(function () { return part(c) }) })
      var all = Rx.concat(
        Rx.of({ type: E.TUNE_STARTED, kind: kind }), log("info", kind + " started"),
        Rx.concat.apply(null, parts),
        then(function () { run = null; return Rx.of({ type: E.TUNE_ENDED, failure: null, restored: true }) })
      ).pipe(Rx.catchError(function (err) {
        if (!err || !err.failure) ports.warn("kef-now: calibration failed: " + err)
        return end(c, err && err.failure ? err.failure : { error: "internal", text: String(err) })
      }))
      // Keeps the PC awake while it runs.
      return new Rx.Observable(function (out) {
        var awake = ports.run(KEEP_AWAKE, {}).subscribe({ error: function () {} })
        var sub = all.subscribe(out)
        return function () { sub.unsubscribe(); awake.unsubscribe() }
      })
    }

    // The run stops early: the user's EQ goes back, then the reason shows.
    function end(c, failure) {
      c.stopping = true
      var restored = !c.touched
      return Rx.concat(
        log(failure.error === "cancelled" ? "info" : "error", "stopped: " + failure.error + (failure.text ? " (" + failure.text + ")" : "")),
        c.touched ? Rx.concat(progress({ phase: "restore" }), putBack(controls.onlyTuned(c.original), function (ok) { restored = ok })) : Rx.EMPTY,
        then(function () {
          run = null
          if (c.kind === "calibrate" && failure.error !== "cancelled") ports.notify({ title: t("tune.failedTitle"), body: errorText(failure) })
          return Rx.of({ type: E.TUNE_ENDED, failure: failure, restored: restored })
        }))
    }

    var STARTS = {}
    STARTS[E.UI_TUNE_CALIBRATE] = "calibrate"
    STARTS[E.UI_TUNE_MEASURE] = "measure"
    var commands$ = event$.pipe(
      Rx.filter(function (e) {
        if (STARTS[e.type]) return run === null
        return (e.type === E.UI_TUNE_CANCEL || e.type === E.UI_EQ_CLOSE) && run !== null && !run.stopping
      }),
      Rx.withLatestFrom(state$),
      Rx.switchMap(function (pair) {
        var kind = STARTS[pair[0].type]
        return kind ? start(kind, pair[1]) : end(run, { error: "cancelled", text: "" })
      }))

    // Test settings left on the speaker by a run that could not clean up.
    var recover$ = state$.pipe(
      Rx.map(function (s) { return sel.connected(s) && s.tune.loaded && s.tune.restore !== null && s.tune.run === null && run === null }),
      Rx.distinctUntilChanged(),
      Rx.switchMap(function (due) {
        if (!due) return Rx.EMPTY
        return now(function (s) {
          var restore = s.tune.restore
          return eq.readEq(ports, s).pipe(Rx.mergeMap(function (r) {
            if (!r.ok) return Rx.EMPTY
            var testing = restore.tests.some(function (x) { return eqProfile.has(r.profile.values, x) })
            var forget = Rx.of({ type: E.TUNE_RESTORE, restore: null })
            if (!testing) return Rx.concat(log("info", "the EQ was changed since the run that stopped; left as it is"), forget)
            var ok = false
            return Rx.concat(
              putBack(restore.values, function (x) { ok = x }),
              then(function () {
                if (!ok) return Rx.EMPTY
                ports.notify({ title: t("tune.failedTitle"), body: t("tune.restored") })
                return Rx.concat(log("info", "your EQ from before the run that stopped is back"), forget)
              }))
          }))
        })
      }))

    return Rx.merge(commands$, recover$)
  })
}

module.exports = { tuneEffect: tuneEffect }
