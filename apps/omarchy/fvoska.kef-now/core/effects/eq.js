// The speaker's EQ: read when the EQ window opens (or the speaker or its
// input changes while it is open: newer firmware can keep an EQ per input),
// then every eqPollSeconds, so a change made in KEF Connect shows.
//
// A write reads the block first and changes only the touched fields, so it
// never undoes a change made elsewhere. The speaker takes a write before it
// applies it, so the write is done when the speaker reports the new values.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var http = require("../speaker-http.js")
var profile = require("../eq/profile.js")
var eqSlice = require("../slices/eq.js")
var coalesce = require("./writes.js").coalesce

var WRITE_GAP_MS = 100
var CONFIRM_EVERY_MS = 150
var HOLD_READS = 3
var RETRY_FACTOR = 3
// After the last command that asked, the EQ is read on for this long.
var ASKED_MS = 30000
// The inputs' profiles change only in KEF Connect.
var INPUTS_EVERY_MS = 30000

// One read → { ok, profile, status, text, missing }. The format the speaker
// used last is asked for first.
function readEq(ports, state) {
  var a = state.assumptions.values
  var last = state.eq.profile
  var paths = last && last.version === 1 ? [a.eqPathV1, a.eqPathV2] : [a.eqPathV2, a.eqPathV1]
  function ask(i) {
    return http.getData(ports, state.settings.host, paths[i]).pipe(Rx.mergeMap(function (res) {
      var p = res.ok ? profile.decode(Model.unwrap(res.json)) : null
      if (p) return Rx.of({ ok: true, profile: p, path: paths[i] })
      // No answer at all says nothing about the path.
      if (!res.status) return Rx.of({ ok: false, status: 0, text: http.reason(res), missing: false })
      if (i + 1 < paths.length) return ask(i + 1)
      return Rx.of({ ok: false, status: res.status, missing: true,
        text: res.ok ? "unknown EQ format: " + String(res.text || "").slice(0, 150) : http.reason(res) })
    }))
  }
  return ask(0)
}

function getRows(ports, state, path) {
  return http.request(ports, state.settings.host, "GET",
    "/api/getRows?path=" + encodeURIComponent(path) + "&roles=%40all&from=0&to=100")
}
function readRanges(ports, state) {
  return getRows(ports, state, state.assumptions.values.eqRangesPath).pipe(
    Rx.map(function (res) { return res.ok ? profile.parseRanges(res.json) : {} }))
}
// The KEF Connect profile of each input, or null.
function readInputs(ports, state) {
  var path = state.assumptions.values.eqInputsPath
  return getRows(ports, state, path).pipe(Rx.map(function (res) {
    var list = res.ok ? profile.parseInputs(res.json, path) : []
    return list.length > 0 ? list : null
  }))
}

function readModel(ports, state) {
  return http.getData(ports, state.settings.host, Model.paths.modelName).pipe(Rx.map(function (res) {
    var v = res.ok ? Model.unwrap(res.json) : null
    return v && typeof v.string_ === "string" ? v.string_.slice(0, 40) : ""
  }))
}

// Read, change, send, and wait until the speaker reports it → one
// { ok, profile, text }. profile: the speaker's EQ after it (null: unknown).
// raw (optional): a whole block to send in place of a patch; patch is then the
// values in it.
//
// An LSX II LT (2.2.91) that gets many changed fields at once reports them
// all, and up to 0.25 s later has some of the old values again. So a change of
// more than one field must be there HOLD_READS times in a row, and what was
// lost is sent again. A speaker where nothing moves gets eqConfirmMs, one that
// takes a part RETRY_FACTOR times that.
function writeEq(ports, state, patch, scheduler, raw) {
  var a = state.assumptions.values
  var tries = Math.max(1, Math.ceil(a.eqConfirmMs / CONFIRM_EVERY_MS))
  function done(p) { return profile.has(p.values, patch) && (!raw || profile.sameProfile(p.raw, raw)) }
  function missing(p) { return Object.keys(profile.diff(p.values, patch)) }

  return readEq(ports, state).pipe(Rx.mergeMap(function (r) {
    if (!r.ok) return Rx.of({ ok: false, profile: null, text: r.text })
    if (done(r.profile)) return Rx.of({ ok: true, profile: r.profile, text: "" })
    var first = missing(r.profile).join()
    var hold = missing(r.profile).length > 1 || raw ? HOLD_READS : 1

    function send(from, reads, moved) {
      var value = raw ? profile.replace(from, raw) : profile.encode(from, patch, a.eqNullFields)
      var body = JSON.stringify({ path: r.path, roles: "value", value: value })
      return http.request(ports, state.settings.host, "POST", "/api/setData", profile.withDecimals(body, a.eqDecimalFields)).pipe(
        Rx.mergeMap(function (res) {
          if (!res.ok) {
            return Rx.of({ ok: false, profile: from,
              text: http.reason(res) + (res.text ? " " + String(res.text).slice(0, 150) : "") })
          }
          return confirm(from, reads, moved, 0, 0)
        }))
    }
    // reads: since the first write; since: after this one; held: in a row with all of it.
    function confirm(seen, reads, moved, since, held) {
      return Rx.timer(CONFIRM_EVERY_MS, scheduler).pipe(
        Rx.mergeMap(function () { return readEq(ports, state) }),
        Rx.mergeMap(function (x) {
          var now = x.ok ? x.profile : seen
          var there = x.ok && done(now)
          if (there && held + 1 >= hold) return Rx.of({ ok: true, profile: now, text: "" })
          moved = moved || missing(now).join() !== first
          if (!there && reads + 1 >= (moved ? RETRY_FACTOR : 1) * tries) {
            return Rx.of({ ok: false, profile: now, text: "the speaker did not take " + (missing(now).join(", ") || "the change") })
          }
          if (x.ok && !there && (held > 0 || since + 1 >= HOLD_READS)) return send(now, reads + 1, moved)
          return confirm(now, reads + 1, moved, since + 1, there ? held + 1 : 0)
        }))
    }
    return send(r.profile, 0, false)
  }))
}

function calibrating(state) { return !!(state.tune && state.tune.run) }

function eqEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }

    function poll() {
      return now(function (s) {
        if (s.eq.writing || calibrating(s)) return Rx.EMPTY
        var writes = s.eq.writes
        return readEq(ports, s).pipe(Rx.map(function (r) {
          return r.ok ? { type: E.EQ_READ, profile: r.profile, writes: writes }
            : { type: E.EQ_READ_FAILED, missing: r.missing, status: r.status, text: r.text }
        }))
      })
    }

    var read$ = state$.pipe(
      Rx.map(function (s) {
        if (!(s.eq.open || s.eq.asked) || !sel.connected(s)) return { on: "", key: "" }
        return { on: s.speaker.generation + " " + s.speaker.source, key: s.settings.host + " " + s.speaker.source }
      }),
      Rx.distinctUntilChanged(function (a, b) { return a.on === b.on }),
      Rx.switchMap(function (x) {
        if (x.on === "") return Rx.EMPTY
        return Rx.concat(
          Rx.of({ type: E.EQ_LOADING, key: x.key }),
          poll(),
          now(function (s) {
            return readRanges(ports, s).pipe(Rx.mergeMap(function (ranges) {
              return readModel(ports, s).pipe(Rx.map(function (model) { return { type: E.EQ_RANGES, ranges: ranges, model: model } }))
            }))
          }),
          now(function (s) {
            return Rx.interval(Math.max(1, s.assumptions.values.eqPollSeconds) * 1000, scheduler).pipe(Rx.exhaustMap(poll))
          }))
      }))

    // The key changes with what is on, so that the list is read again then.
    var inputs$ = state$.pipe(
      Rx.map(function (s) {
        if (!(s.eq.open || s.eq.asked) || !sel.connected(s) || s.eq.status !== "ready" || calibrating(s)) return ""
        return s.speaker.generation + " " + s.speaker.source + " " + profile.who(s.eq.profile.raw).id
      }),
      Rx.distinctUntilChanged(),
      Rx.switchMap(function (key) {
        if (key === "") return Rx.EMPTY
        return Rx.timer(0, INPUTS_EVERY_MS, scheduler).pipe(Rx.exhaustMap(function () {
          return now(function (s) { return readInputs(ports, s) })
        }), Rx.map(function (list) { return { type: E.EQ_INPUTS, list: list } }))
      }))

    // A whole profile first, then what was changed since.
    function writeLoad() {
      return now(function (s) {
        var load = s.eq.load
        if (!load || calibrating(s)) return Rx.EMPTY
        return Rx.concat(
          Rx.of({ type: E.EQ_WRITING, values: { profile: profile.who(load.raw).name } }),
          writeEq(ports, s, load.values, scheduler, load.raw).pipe(Rx.map(function (r) {
            return { type: E.EQ_WRITTEN, ok: r.ok, values: {}, load: load, profile: r.profile, text: r.text }
          })))
      })
    }
    function writePending() {
      return now(function (s) {
        var patch = s.eq.pending
        if (Object.keys(patch).length === 0 || calibrating(s)) return Rx.EMPTY
        return Rx.concat(
          Rx.of({ type: E.EQ_WRITING, values: patch }),
          writeEq(ports, s, patch, scheduler).pipe(Rx.map(function (r) {
            return { type: E.EQ_WRITTEN, ok: r.ok, values: patch, profile: r.profile, text: r.text }
          })))
      })
    }
    var write$ = coalesce(
      event$.pipe(Rx.filter(function (e) { return e.type === E.UI_EQ_SET || e.type === E.UI_EQ_LOAD })),
      function () { return Rx.concat(writeLoad(), Rx.defer(writePending)) },
      WRITE_GAP_MS, scheduler)

    var reset$ = event$.pipe(
      Rx.filter(function (e) { return e.type === E.UI_EQ_RESET }),
      Rx.withLatestFrom(state$),
      Rx.map(function (pair) {
        var patch = eqSlice.resetPatch(pair[1].eq)
        return patch === null ? { type: E.UI_EQ_LOAD, raw: pair[1].eq.baseRaw } : { type: E.UI_EQ_SET, values: patch }
      }))

    var asked$ = event$.pipe(
      Rx.filter(function (e) { return e.type === E.UI_EQ_ASK }),
      Rx.switchMap(function () { return Rx.timer(ASKED_MS, scheduler) }),
      Rx.map(function () { return { type: E.EQ_ASK_ENDED } }))

    return Rx.merge(read$, inputs$, write$, reset$, asked$)
  })
}

module.exports = { eqEffect: eqEffect, readEq: readEq, writeEq: writeEq, readInputs: readInputs, CONFIRM_EVERY_MS: CONFIRM_EVERY_MS }
