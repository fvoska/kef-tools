// Calibration: one command, no one needed in the room.
//
//   ready      mic, output, speaker on and on the PC's input, its EQ read
//   fans       the PC's fans slow down, if the user wants that (effects/fans.js)
//   level      quiet sweeps until the level is right, the speaker turned up
//              when the loudest is too quiet, and the subwoofer heard; what is
//              wrong shows now, while the user is still there
//   countdown  time to leave
//   subs       the crossovers: three bass sweeps each (core/tune/sub.js)
//   sweeps     core/tune/plan.js: each EQ state
//   verify     the suggestion is swept; what the prediction missed corrects the
//              model for the next round
//   finish     the EQ that measured best stays on (it can be the user's own)
//              and is saved as a profile
//
// ui/tuneMeasure only sweeps the EQ as it is now.
//
// While a sweep plays, tune/live events carry what is heard so far.
//
// The user's EQ goes back after a failure, a cancel or a closed window, and the
// volume always. Before any test setting goes to the speaker it is noted in
// tune.restore, with the user's own (saved in calibration.json); if that could
// not be put back, or the shell died, it is put back at the next connection,
// but only if a test setting is still on.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var controls = require("../eq/controls.js")
var eqProfile = require("../eq/profile.js")
var eqSlice = require("../slices/eq.js")
var curves = require("../tune/curves.js")
var fit = require("../tune/fit.js")
var plan = require("../tune/plan.js")
var session = require("../tune/session.js")
var subwoofer = require("../tune/sub.js")
var errorText = require("../tune/view.js").errorText
var eq = require("./eq.js")
var fans = require("./fans.js")
var files = require("./tune-files.js")
var http = require("../speaker-http.js")
var write = require("./writes.js").write
var makeProfile = require("./profiles.js").make

var INPUT_WAIT_MS = 20000
var SWEEP_GRACE_MS = 30000
var MAX_LEVEL_SWEEPS = 6
// A write that was cut off may still land: wait before the user's EQ goes back.
var RESTORE_AFTER_MS = 500
var RESTORE_WAITS_S = [1, 3, 10]
var VOLUME_CONFIRM_MS = 150
var VOLUME_READS = 10
// The computer's volume for a device, for the log; on a Mac it is not known.
function inDb(v) { return typeof v === "number" ? " (" + v + " dB)" : "" }
var KEEP_AWAKE = ["systemd-inhibit", "--what=idle:sleep", "--who=KEF Now", "--why=Measuring the room", "sleep", "3600"]
// Trying again does not help these; nor, while the user is there, the rest.
var FINAL = ["noNumpy", "noTools", "file", "rate", "helper"]
var FINAL_AT_START = FINAL.concat(["noDevice", "pcMuted", "playing", "rerouted", "play", "record"])
// The sub's sweeps are at this sub level (dB).
var SUB_BASE = 0
// Above this the sub plays nothing: its level changes nothing there.
var SUB_ENDS_HZ = 400
var SUB_SILENT_DB = 30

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
function seq(list) { return Rx.concat.apply(null, list) }

// The chosen device, or the first that looks right.
function pick(list, chosen) {
  return list.filter(function (d) { return chosen !== "" ? d.name === chosen : d.match })[0] || null
}

function whatOf(state) {
  return { kind: state.kind, axis: state.axis || "", level: state.level === undefined ? null : state.level }
}

function tuneEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    // The run that is on, or null: { kind, a (the assumptions), touched,
    // stopping, original (EQ values), … }. The parts below fill it in.
    var run = null

    function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }
    function wait(ms) { return Rx.timer(ms, scheduler).pipe(Rx.ignoreElements()) }
    function then(fn) { return Rx.defer(function () { return fn() || Rx.EMPTY }) }

    // ---------------------------------------------------------- the EQ

    // Notes what will be on the speaker, before it is: EQ values, or a volume.
    function noted(c, patch) {
      c.restore = Object.assign({ values: controls.changeable(c.original), tests: [], volume: null }, c.restore, patch)
      return Rx.of({ type: E.TUNE_RESTORE, restore: c.restore })
    }
    function note(c, values) {
      var tests = c.restore ? c.restore.tests : []
      var known = tests.some(function (x) { return JSON.stringify(x) === JSON.stringify(values) })
      return known ? Rx.EMPTY : noted(c, { tests: tests.concat([values]) })
    }
    function noteVolume(c, v) {
      var had = c.restore && c.restore.volume
      return noted(c, { volume: { mine: c.mine, tests: (had ? had.tests : []).concat([v]) } })
    }

    // The EQ gets `values`, and time to settle. refused (optional): called in
    // place of failing when the speaker answers but does not take them.
    function put(c, values, refused) {
      function attempt(i) {
        return now(function (s) { return eq.writeEq(ports, s, values, scheduler) }).pipe(Rx.mergeMap(function (r) {
          if (r.ok) { c.profile = r.profile; return wait(c.a.eqSettleMs) }
          if (refused && r.profile && i > 0) return refused(r.text)
          var next = c.a.retryWaitsSeconds[i]
          if (next === undefined) return fail("eq", r.text)
          return Rx.concat(log("warn", "the EQ was not set (" + r.text + "); again in " + next + " s"),
            progress({ retry: i + 1 }), wait(next * 1000), attempt(i + 1))
        }))
      }
      return then(function () {
        c.touched = true
        return Rx.concat(note(c, values), attempt(0), progress({ retry: 0 }))
      })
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

    // ---------------------------------------------------------- the volume

    // The speaker's volume, asked for now → what fn(volume or null) gives.
    function readVolume(fn) {
      return now(function (s) {
        return http.getData(ports, s.settings.host, Model.paths.volume).pipe(Rx.mergeMap(function (res) {
          var v = res.ok ? Model.unwrap(res.json) : null
          var known = v && typeof v.i32_ === "number"
          return Rx.concat(
            known ? Rx.of({ type: E.SPEAKER_READ, generation: s.speaker.generation, path: Model.paths.volume, value: v, at: ports.now() }) : Rx.EMPTY,
            fn(known ? Math.round(v.i32_) : null))
        }))
      })
    }

    // Sets the volume and waits until the speaker has it → events; then what
    // done(ok) gives.
    function turn(to, done) {
      function confirm(left) {
        return readVolume(function (v) {
          if (v === to) return done(true)
          return left > 0 ? Rx.concat(wait(VOLUME_CONFIRM_MS), confirm(left - 1)) : done(false)
        })
      }
      return Rx.concat(
        now(function (s) { return write(s, ports, Model.paths.volume, "value", Model.i32(to), false) }),
        then(function () { return confirm(VOLUME_READS) }))
    }

    // The speaker plays at `to` from here on.
    function setVolume(c, to) {
      return then(function () {
        if (to === c.volume) return Rx.EMPTY
        return Rx.concat(noteVolume(c, to), log("info", "speaker volume " + c.volume + " -> " + to), turn(to, function (ok) {
          if (!ok) return fail("volumeSet", String(to))
          c.volume = to
          return progress({ volume: to })
        }))
      })
    }

    // The user's volume again (noted: { mine, tests }), unless someone set
    // another one since → events; done(ok) says how it went.
    function volumeBack(noted, done) {
      function attempt(i) {
        function again() {
          if (i >= RESTORE_WAITS_S.length) { done(false); return log("error", "your volume (" + noted.mine + ") could not be put back") }
          return Rx.concat(wait(RESTORE_WAITS_S[i] * 1000), attempt(i + 1))
        }
        return readVolume(function (v) {
          if (v === null) return again()
          if (v === noted.mine || noted.tests.indexOf(v) < 0) { done(true); return Rx.EMPTY }
          return turn(noted.mine, function (ok) {
            if (!ok) return again()
            done(true)
            return log("info", "speaker volume " + v + " -> " + noted.mine + ", as before")
          })
        })
      }
      return attempt(0)
    }

    // ---------------------------------------------------------- sweeps

    // One sweep: what is heard as it plays, then what `done(answer)` gives.
    // o: { channel, level, label, bass } (bass: the subwoofer's short sweep).
    function sweep(c, o, done) {
      return then(function () {
        var a = c.a
        var args = ["python3", "-I", ports.paths.measureHelper, "sweep", "--live", "--source", c.mic.name, "--sink", c.output.name,
          "--channel", o.channel, "--level=" + o.level, "--label", o.label]
        if (c.calFile !== "") args.push("--cal", c.calFile)
        if (o.bass) args.push("--range", String(a.subSweep.from), String(a.subSweep.to), "--seconds", String(a.subSweep.seconds))
        var answer = null
        var code = null
        return Rx.concat(
          Rx.of({ type: E.TUNE_LIVE, channel: o.channel, from: 0, db: [] }),
          ports.lines(args).pipe(
            Rx.takeUntil(Rx.timer((a.sweepSeconds + a.sweepTailSeconds) * 1000 + SWEEP_GRACE_MS, scheduler)),
            Rx.mergeMap(function (x) {
              if (x.line === undefined) { code = x.code; return Rx.EMPTY }
              var v = null
              try { v = JSON.parse(x.line) } catch (e) { v = null }
              if (!v || typeof v !== "object") return Rx.EMPTY
              if (Array.isArray(v.live)) return Rx.of({ type: E.TUNE_LIVE, channel: o.channel, from: v.from, db: v.live })
              answer = v
              return Rx.EMPTY
            })),
          then(function () {
            return done(answer || (code === null ? { ok: false, error: "timeout" }
              : { ok: false, error: "helper", text: "kef-now-measure sweep exited with " + code }))
          }))
      })
    }

    function heardText(r) {
      return r.ok ? r.snrDb + " dB over the background, peak " + r.peakDb + " dB" : r.error + (r.text ? " (" + r.text + ")" : "")
    }

    // The volumes are part of the measurement: someone or something changed one?
    function volumeChanged(c, r, s) {
      if (s.speaker.volume !== c.volume || s.speaker.muted) return "volume"
      if (c.outputDb === undefined) { c.outputDb = r.outputDb; c.micDb = r.micDb }
      function moved(a, b) { return typeof a === "number" && typeof b === "number" && Math.abs(a - b) > 0.3 }
      return moved(c.outputDb, r.outputDb) || moved(c.micDb, r.micDb) ? "pcVolume" : ""
    }

    // A sweep that counts: again after a wait while it is noisy or failed.
    function record(c, o, take) {
      function attempt(i) {
        return sweep(c, Object.assign({ level: c.level }, o), function (r) {
          var noisy = r.ok && r.snrDb !== null && r.snrDb < c.a.sweepMinSnrDb
          var line = log(r.ok && !noisy ? "info" : "warn", o.label + " " + o.channel + ": " + heardText(r))
          if (r.ok && !noisy) {
            return Rx.concat(line, now(function (s) {
              var changed = volumeChanged(c, r, s)
              if (changed !== "") return fail(changed)
              take(r)
              c.step++
              return progress({ step: c.step, retry: 0 })
            }))
          }
          var next = c.a.retryWaitsSeconds[i]
          if (next === undefined || FINAL.indexOf(r.error) >= 0) return Rx.concat(line, fail(noisy ? "noisy" : r.error, r.text, { snrDb: r.snrDb }))
          return Rx.concat(line, progress({ retry: i + 1 }), wait(next * 1000), attempt(i + 1))
        })
      }
      return Rx.concat(progress({ channel: o.channel }), attempt(0))
    }

    // The response of the EQ as it is → take(db, together): together is what
    // the sweep with both speakers gave.
    function response(c, label, take) {
      var heard = {}
      return Rx.concat(
        seq(plan.channels("whole").map(function (channel) {
          return record(c, { channel: channel, label: label }, function (r) { heard[channel] = r.db })
        })),
        then(function () { take(curves.whole(heard.both, heard.left, heard.right, c.a.togetherBelowHz), heard.both) }))
    }
    // Only both speakers together → take(db).
    function together(c, label, take) { return record(c, { channel: "both", label: label }, function (r) { take(r.db) }) }

    // Part i of the run starts; it is done with heard(…).
    function part(c, i, phase) { return then(function () { c.part = i; return progress({ phase: phase, part: i }) }) }
    function heard(c, db, rms) { return Rx.of({ type: E.TUNE_HEARD, what: c.parts[c.part].what, db: db, rms: rms }) }

    // ---------------------------------------------------------- ready

    function ready(c) {
      var find = files.devices(ports, scheduler).pipe(Rx.mergeMap(function (answer) {
        var found = Rx.of({ type: E.TUNE_DEVICES, answer: answer })
        if (!answer.ok) return Rx.concat(found, fail(answer.error, answer.text))
        if (answer.numpy === false) return Rx.concat(found, fail("noNumpy"))
        c.mic = pick(answer.sources || [], c.wanted.mic)
        c.output = pick(answer.sinks || [], c.wanted.output)
        if (!c.mic) return Rx.concat(found, fail("noMic"))
        if (!c.output) return Rx.concat(found, fail("noOutput"))
        var between = (c.output.filters || []).concat(answer.effects || []).filter(function (x, i, all) { return all.indexOf(x) === i })
        return Rx.concat(found, between.length > 0 ? log("warn", between.join(", ") + " can change what plays through the speaker; the sweeps go around it") : Rx.EMPTY,
          log("info", "mic " + c.mic.label + inDb(c.mic.volumeDb) + ", output " + c.output.label
          + inDb(c.output.volumeDb) + ", calibration file " + (c.calFile || "none")))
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
          c.volume = c.mine = s.speaker.volume
          c.input = s.speaker.source
          c.ranges = eqSlice.ranges(s)
          var v = c.original
          c.hasSub = c.kind === "calibrate" && c.wanted.sub && controls.subOn(v)
            && ["subwooferGain", "subwooferPolarity", "subOutLPFreq"].every(function (f) { return f in v })
          return Rx.concat(Rx.of({ type: E.EQ_READ, profile: r.profile }), c.kind === "calibrate" ? list(c) : Rx.EMPTY)
        }))
      })
      return Rx.concat(find, input, eqNow)
    }

    // What there is to do, for the window: c.parts, and how many sweeps.
    function list(c) {
      c.crossovers = c.hasSub ? plan.crossovers(c.a.subCrossovers, c.original) : []
      var states = plan.states(c.a.testLevels, c.original, c.ranges, c.hasSub ? { subwooferGain: SUB_BASE } : null)
      c.parts = c.crossovers.map(function (x) { return { what: { kind: "sub", high: x[0], low: x[1] }, rms: null, done: false } })
        .concat(states.map(function (x) { return { what: whatOf(x), rms: null, done: false } }))
        .concat([{ what: { kind: "suggestion" }, rms: null, done: false }])
      c.step = 0
      c.total = c.crossovers.length * 3 + states.concat([{ kind: "suggestion" }])
        .reduce(function (sum, x) { return sum + plan.channels(x.kind).length }, 0)
      return progress({ parts: c.parts, step: 0, total: c.total })
    }

    // ---------------------------------------------------------- the PC's fans

    function quietFans(c) {
      return now(function (s) {
        var args = fans.wanted(s.settings.fans)
        return args.length === 0 ? Rx.EMPTY : Rx.concat(progress({ phase: "fans" }), fans.hold(c, ports, scheduler, args))
      })
    }

    // ---------------------------------------------------------- level

    // The volume to start with: the user's number, or as it is. Measuring once
    // goes back to the last measurement's, so that the two can be compared.
    function startVolume(c, s) {
      var limits = sel.limitRange(s)
      if (!c.auto) return Math.max(limits.min, Math.min(c.wanted.volume, limits.max))
      var old = s.tune.session
      var joins = c.kind === "measure" && old && typeof old.volume === "number" && session.sameFixed(old.fixed, c.original)
      return joins && old.volume <= Math.max(c.cap, c.mine) ? old.volume : c.mine
    }

    // Sets c.level, and c.volume with it: the sweep gets louder first, then
    // (when the volume is automatic) the speaker.
    function level(c) {
      function attempt(n, at) {
        return Rx.concat(progress({ phase: "level", channel: "left", volume: c.volume }), sweep(c, { channel: "left", level: at, label: "level" }, function (r) {
          var line = log("info", "level " + at + " dB, volume " + c.volume + ": " + heardText(r))
          if (FINAL_AT_START.indexOf(r.error) >= 0) return Rx.concat(line, fail(r.error, r.text))
          return Rx.concat(line, now(function (s) {
            // Someone turned it: what was heard says nothing about the next sweep.
            if (s.speaker.volume !== c.volume || s.speaker.muted) return fail("volume")
            var next = plan.nextLevel(at, r, c.a)
            if (next !== at && n < MAX_LEVEL_SWEEPS) return attempt(n + 1, next)
            var louder = c.auto && at >= c.a.sweepLevelsDb.highest ? plan.nextVolume(c.volume, r, c.a, c.cap) : c.volume
            if (louder !== c.volume) return Rx.concat(setVolume(c, louder), then(function () { return attempt(1, at) }))
            var more = { snrDb: r.snrDb, volume: c.auto ? c.volume : null }
            if (!r.ok) return fail(r.error, r.text, more)
            if (r.snrDb !== null && r.snrDb < c.a.sweepMinSnrDb + 5) return fail("quiet", "", more)
            c.level = at
            return Rx.EMPTY
          }))
        }))
      }
      var volume = now(function (s) {
        c.auto = c.wanted.volume < 0
        c.cap = plan.volumeCap(c.a, s.settings.limitMax, s.speaker.maxVolume)
        return setVolume(c, startVolume(c, s))
      })
      var right = Rx.concat(progress({ channel: "right" }), then(function () {
        return sweep(c, { channel: "right", level: c.level, label: "level" }, function (r) {
          var line = log("info", "level " + c.level + " dB, right: " + heardText(r))
          return r.ok ? line : Rx.concat(line, fail(r.error === "notHeard" || r.error === "silent" ? "noRight" : r.error, r.text))
        })
      }))
      return Rx.concat(volume, attempt(1, c.a.sweepLevelsDb.first), right)
    }

    // ---------------------------------------------------------- the subwoofer

    // Three bass sweeps at crossover i, both speakers at once → take(set).
    function trio(c, i, take) {
      var x = c.crossovers[i]
      var up = c.a.subSweep.boostDb
      var top = (c.ranges.subwooferGain || [0, 0])[1]
      if (SUB_BASE + up > top) up = -up
      var plain = fit.valuesOf(plan.neutralLevels(c.original, SUB_BASE))
      var got = []
      function one(inverted, gain, name) {
        return Rx.concat(
          put(c, Object.assign({}, plain, plan.crossoverValues(x, inverted, gain, c.original))),
          record(c, { channel: "both", bass: true, label: "sub " + x[0] + "-" + x[1] + " " + name }, function (r) { got.push(r.db) }))
      }
      return Rx.concat(
        one(false, SUB_BASE, "normal"), one(true, SUB_BASE, "inverted"), one(false, SUB_BASE + up, "louder"),
        then(function () { take({ high: x[0], low: x[1], parts: subwoofer.split(got[0], got[1], got[2], up), normal: got[0] }) }))
    }

    function subSpans(c) { return { bass: curves.span(c.a.subFitHz.bass), anchor: curves.span(c.a.subFitHz.anchor) } }
    function gainsFrom(from, to) {
      var out = []
      for (var g = Math.ceil(from); g <= to; g++) out.push(g)
      return out
    }
    function bestSub(c, sets, gains, wanted) {
      return subwoofer.best(sets, wanted, { gains: gains, base: SUB_BASE, at: subSpans(c), cap: c.a.fitDipCapDb })
    }

    // The first crossover, before the user leaves: is the sub on, and is its
    // own volume knob near enough for KEF's range?
    function subCheck(c) {
      if (!c.hasSub) return Rx.EMPTY
      function attempt(n) {
        var set = null
        return Rx.concat(part(c, 0, "level"), trio(c, 0, function (x) { set = x }), now(function (s) {
          var under = subwoofer.under(set.parts, subSpans(c))
          var need = bestSub(c, [set], gainsFrom(-30, 30), session.target(s).db)
          var line = log("info", "the sub alone is " + db1(under) + " dB under the speakers; best at a sub level of " + need.gain + " dB")
          // A sub that slept wakes from the first sweeps.
          if (under > SUB_SILENT_DB) {
            if (n > 1) return Rx.concat(line, fail("subSilent"))
            c.step -= 3
            return Rx.concat(line, attempt(n + 1))
          }
          if (Math.abs(need.gain) > c.a.subKnobDb) return Rx.concat(line, fail(need.gain > 0 ? "subUp" : "subDown", String(Math.abs(need.gain))))
          c.sets = [set]
          return Rx.concat(line, heard(c, set.normal, null))
        }))
      }
      return attempt(1)
    }

    // The other crossovers, and the choice: c.subFields, c.sub, c.subEffects.
    function subs(c) {
      if (!c.hasSub) return Rx.EMPTY
      var rest = c.crossovers.slice(1).map(function (x, i) {
        return Rx.concat(part(c, i + 1, "sweep"), trio(c, i + 1, function (set) { c.sets.push(set) }),
          then(function () { return heard(c, c.sets[c.sets.length - 1].normal, null) }))
      })
      return Rx.concat(seq(rest), now(function (s) {
        var wanted = session.target(s).db
        var r = c.ranges.subwooferGain || [-10, 10]
        var gains = gainsFrom(r[0], r[1])
        function choice(sets) {
          var b = bestSub(c, sets, gains, wanted)
          return { high: sets[b.index].high, low: sets[b.index].low, inverted: b.inverted, gain: b.gain, rms: Math.round(b.rms * 100) / 100 }
        }
        var tried = c.sets.map(function (set) { return choice([set]) })
        var won = choice(c.sets)
        var set = c.sets.filter(function (x) { return x.high === won.high && x.low === won.low })[0]
        c.sub = Object.assign({ tried: tried }, won)
        c.subFields = plan.crossoverValues([won.high, won.low], won.inverted, won.gain, c.original)
        var at = subwoofer.join(set.parts, won.gain - SUB_BASE, won.inverted)
        c.subEffects = gains.filter(function (g) { return g !== won.gain }).map(function (g) {
          var other = subwoofer.join(set.parts, g - SUB_BASE, won.inverted)
          return { level: g, db: at.map(function (v, k) { return curves.FREQS[k] > SUB_ENDS_HZ ? 0 : Math.round((other[k] - v) * 100) / 100 }) }
        })
        return seq(tried.map(function (x) {
          return log("info", "crossover " + x.high + "/" + x.low + " Hz: best at " + x.gain + " dB" + (x.inverted ? ", inverted" : "") + ", error " + db1(x.rms) + " dB")
        }))
      }))
    }

    // ---------------------------------------------------------- the settings

    function countdown(c) {
      var ticks = []
      for (var left = Math.round(c.a.leaveSeconds); left > 0; left--) ticks.push(progress({ phase: "countdown", left: left }), wait(1000))
      return seq(ticks).pipe(
        Rx.takeUntil(event$.pipe(Rx.filter(function (e) { return e.type === E.UI_TUNE_GO }))))
    }

    // A swept EQ, as it is kept. values: the fields that differ from the user's.
    function result(c, s, what, levels, values, db, predicted) {
      var all = Object.assign({}, c.original, values)
      return {
        kind: what.kind, axis: what.axis || "", level: what.level === undefined ? null : what.level, levels: levels,
        values: controls.changeable(all), fixed: session.fixedOf(all), db: db, predicted: predicted,
        rms: Math.round(session.score(s, db, session.target(s).db).rms * 100) / 100
      }
    }

    function newSession(c, s) {
      var target = session.target(s)
      return {
        at: ports.now(), name: s.speaker.deviceName, input: c.input, volume: c.volume, level: c.level,
        cal: s.tune.cal.info ? String(s.tune.cal.info.name || "") : "",
        target: { id: target.id, name: target.name }, original: c.original,
        fixed: session.fixedOf(Object.assign({}, c.original, c.subFields)),
        positions: [], moved: 0, sub: c.sub || null, results: [], best: -1
      }
    }

    function sweeps(c) {
      var states = plan.states(c.a.testLevels, c.original, c.ranges, c.subFields || null)
      var position = { name: "main", levels: {}, neutral: null, effects: {}, correction: null }
      if (c.subEffects) position.effects.sub = c.subEffects
      // Both speakers together at neutral: what the settings are compared with.
      var ground = null
      var moved = 0
      var results = []
      function one(state, i) {
        var label = state.kind === "axis" ? state.axis + " " + state.level : state.kind
        var values = plan.valuesFor(state, c.original, c.subFields)
        var skipped = false
        function refused(text) {
          skipped = true
          c.step += plan.channels(state.kind).length
          return Rx.concat(log("warn", "the speaker does not take " + label + " (" + text + "); left out"), progress({ step: c.step, retry: 0 }))
        }
        var db = null
        var change = null
        function take(whole, both) {
          if (plan.channels(state.kind).length > 1) {
            db = whole
            if (state.kind === "neutral") ground = both
            return
          }
          change = curves.subtract(whole, ground)
          db = curves.add(position.neutral, change)
        }
        return Rx.concat(
          part(c, c.crossovers.length + i, "sweep"),
          put(c, values, state.kind === "axis" ? refused : undefined),
          then(function () {
            if (skipped) return Rx.EMPTY
            return plan.channels(state.kind).length > 1 ? response(c, label, take) : together(c, label, take)
          }),
          now(function (s) {
            if (skipped) return Rx.EMPTY
            var r = result(c, s, whatOf(state), state.levels, values, db, null)
            results.push(r)
            if (state.kind === "neutral") { position.neutral = db; position.levels = state.levels }
            else if (state.kind === "again") moved = curves.distance(change, curves.zeros(), session.range(s))
            else if (state.kind === "axis") {
              (position.effects[state.axis] = position.effects[state.axis] || []).push({ level: state.level, db: change })
            }
            return heard(c, db, r.rms)
          }))
      }
      return Rx.concat(
        seq(states.map(one)),
        now(function (s) {
          var x = newSession(c, s)
          x.positions = [position]
          x.moved = Math.round(moved * 100) / 100
          x.results = results
          c.session = x
          return Rx.concat(
            log(x.moved > c.a.movedWarnDb ? "warn" : "info", "first and last neutral sweep differ by " + x.moved + " dB"),
            Rx.of({ type: E.TUNE_SESSION, session: x }))
        }))
    }

    // Suggest, sweep, correct the model, again.
    function verify(c) {
      function round(n) {
        return now(function (s) {
          var x = c.session
          var best = x.results[session.best(x.results)]
          var suggestion = fit.suggest(x.positions, {
            target: session.target(s).db, range: c.a.fitRangeHz, cap: c.a.fitDipCapDb, within: c.a.fitSimplerWithinDb, ranges: c.ranges
          })
          var line = log("info", "suggestion " + n + ": " + levelsText(suggestion.levels) + "; predicted error " + db1(suggestion.rms)
            + " dB, best measured " + db1(best.rms) + " dB")
          var values = Object.assign({}, c.subFields, fit.valuesOf(suggestion.levels))
          var tried = session.resultFor(x, Object.assign({}, c.original, values)) >= 0
          if (tried || suggestion.rms > best.rms - c.a.fitSimplerWithinDb) return line
          var predicted = fit.predict(x.positions[0], suggestion.levels)
          var i = c.parts.length - 1
          if (n > 1) {
            c.parts = c.parts.concat([{ what: { kind: "suggestion" }, rms: null, done: false }])
            c.total += plan.channels("suggestion").length
            i++
          }
          return Rx.concat(
            line,
            now(function (x) {
              // The parts as the state has them (done, rms), and the new one.
              return progress({ parts: x.tune.run.parts.concat(c.parts.slice(x.tune.run.parts.length)), step: c.step, total: c.total, predicted: predicted })
            }),
            part(c, i, "verify"),
            put(c, values),
            response(c, "suggestion " + n, function (db) {
              var p = Object.assign({}, x.positions[0], { correction: null })
              p.correction = { db: curves.smooth(curves.subtract(db, fit.predict(p, suggestion.levels)), 6), levels: suggestion.levels }
              c.session = Object.assign({}, x, {
                positions: [p], results: x.results.concat([result(c, s, { kind: "suggestion" }, suggestion.levels, values, db, predicted)])
              })
            }),
            then(function () {
              var r = c.session.results[c.session.results.length - 1]
              return Rx.concat(heard(c, r.db, r.rms), log("info", "measured error " + db1(r.rms) + " dB"),
                n <= c.a.refineRounds ? round(n + 1) : Rx.EMPTY)
            }))
        })
      }
      return round(1)
    }

    function finish(c) {
      return then(function () {
        var x = c.session
        x = c.session = Object.assign({}, x, { best: session.best(x.results) })
        var won = x.results[x.best]
        var mine = won.kind === "before" || eqProfile.has(controls.changeable(c.original), won.values)
        return Rx.concat(
          put(c, won.values),
          // The EQ is as it should be now; the volume is what is left.
          then(function () { return c.restore.volume ? noted(c, { tests: [] }) : Rx.of({ type: E.TUNE_RESTORE, restore: null }) }),
          then(function () {
            return Rx.of(
              { type: E.TUNE_SESSION, session: x }, { type: E.EQ_READ, profile: c.profile },
              { type: E.LOG_LINE, level: "info", text: "calibration: done, " + levelsText(won.levels) + "; error " + db1(x.results[0].rms)
                + " -> " + db1(won.rms) + " dB" })
          }),
          now(function (s) {
            ports.notify({ title: t("tune.doneTitle"), body: mine ? t("tune.doneSame", [db1(won.rms)])
              : t("tune.doneBody", [db1(x.results[0].rms), db1(won.rms)]) })
            if (mine) return Rx.EMPTY
            return Rx.of({ type: E.PROFILE_ADDED,
              profile: makeProfile(s, "Calibrated " + stamp(ports.now()), c.profile.values, ports.now()) })
          }))
      })
    }

    // Only the EQ as it is: one response.
    function measureNow(c) {
      c.parts = [{ what: { kind: "now" }, rms: null, done: false }]
      c.step = 0
      var db = null
      return Rx.concat(
        progress({ parts: c.parts, step: 0, total: plan.channels("now").length }),
        part(c, 0, "sweep"),
        response(c, "now", function (x) { db = x }),
        now(function (s) {
          var old = s.tune.session
          var levels = fit.levelsOf(c.original)
          // The same volume, crossover and so on: another sweep of that measurement.
          var joins = old && old.volume === c.volume && session.sameFixed(old.fixed, c.original)
          var x = joins ? old : newSession(c, s)
          if (!joins) x.positions = [{ name: "main", levels: levels, neutral: db, effects: {}, correction: null }]
          var predicted = joins && fit.unswept(x.positions[0], levels).length === 0 ? fit.predict(x.positions[0], levels) : null
          var r = result(c, s, { kind: "now" }, levels, {}, db, predicted)
          return Rx.concat(heard(c, db, r.rms), Rx.of({ type: E.TUNE_SESSION, session: Object.assign({}, x, { results: x.results.concat([r]).slice(-80) }) }))
        }))
    }

    // ---------------------------------------------------------- the run

    function start(kind, s) {
      var c = run = {
        kind: kind, a: s.assumptions.values, wanted: s.settings.calibration, calFile: s.settings.calibration.file,
        auto: true, cap: 0, volume: 0, mine: 0, touched: false, stopping: false, step: 0, total: 0, level: 0, part: -1, parts: [], restore: null, hasSub: false,
        fans: null
      }
      // Each part starts when the one before is done: it needs what that found.
      var parts = (kind === "calibrate" ? [ready, quietFans, level, subCheck, countdown, subs, sweeps, verify, finish] : [ready, quietFans, level, measureNow])
        .map(function (fn) { return then(function () { return fn(c) }) })
      var all = Rx.concat(
        Rx.of({ type: E.TUNE_STARTED, kind: kind }), log("info", kind + " started"),
        seq(parts),
        then(function () {
          var restored = true
          return Rx.concat(
            fans.release(c),
            c.restore && c.restore.volume ? volumeBack(c.restore.volume, function (ok) { restored = ok }) : Rx.EMPTY,
            then(function () { run = null; return Rx.of({ type: E.TUNE_ENDED, kind: c.kind, failure: null, restored: restored }) }))
        })
      ).pipe(Rx.catchError(function (err) {
        if (!err || !err.failure) ports.warn("kef-now: calibration failed: " + (err && err.stack ? err.stack : err))
        return end(c, err && err.failure ? err.failure : { error: "internal", text: String(err) })
      }))
      // Keeps the PC awake while it runs.
      return new Rx.Observable(function (out) {
        var awake = ports.run(KEEP_AWAKE, {}).subscribe({ error: function () {} })
        var sub = all.subscribe(out)
        return function () { sub.unsubscribe(); awake.unsubscribe() }
      })
    }

    // The run stops early: the user's volume and EQ go back, then the reason
    // shows. The volume first, the loud part.
    function end(c, failure) {
      c.stopping = true
      var eqBack = !c.touched
      var turned = c.restore && c.restore.volume
      var volumeOk = !turned
      return Rx.concat(
        fans.release(c),
        log(failure.error === "cancelled" ? "info" : "error", "stopped: " + failure.error + (failure.text ? " (" + failure.text + ")" : "")),
        c.touched || turned ? progress({ phase: "restore" }) : Rx.EMPTY,
        turned ? Rx.concat(wait(RESTORE_AFTER_MS), volumeBack(turned, function (ok) { volumeOk = ok })) : Rx.EMPTY,
        c.touched ? putBack(controls.changeable(c.original), function (ok) { eqBack = ok }) : Rx.EMPTY,
        then(function () {
          var restored = eqBack && volumeOk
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
          var turned = restore.volume
          var ok = true
          // Something of the run was still on.
          var was = false
          var volume = turned ? Rx.concat(
            readVolume(function (v) { was = v !== null && v !== turned.mine && turned.tests.indexOf(v) >= 0; return Rx.EMPTY }),
            volumeBack(turned, function (x) { ok = x })) : Rx.EMPTY
          var theEq = eq.readEq(ports, s).pipe(Rx.mergeMap(function (r) {
            if (!r.ok) { ok = false; return Rx.EMPTY }
            var testing = restore.tests.some(function (x) { return eqProfile.has(r.profile.values, x) })
            if (!testing) return log("info", "the EQ was changed since the run that stopped; left as it is")
            was = true
            return putBack(restore.values, function (x) { ok = ok && x })
          }))
          return Rx.concat(
            volume,
            restore.tests.length > 0 ? theEq : Rx.EMPTY,
            then(function () {
              if (!ok) return Rx.EMPTY
              if (was) ports.notify({ title: t("tune.failedTitle"), body: t("tune.restored") })
              return Rx.concat(was ? log("info", "the speaker is as it was before the run that stopped") : Rx.EMPTY, Rx.of({ type: E.TUNE_RESTORE, restore: null }))
            }))
        })
      }))

    // Without this effect no one would stop the helper.
    return Rx.merge(commands$, recover$).pipe(Rx.finalize(function () { if (run && run.fans) run.fans.sub.unsubscribe() }))
  })
}

module.exports = { tuneEffect: tuneEffect }
