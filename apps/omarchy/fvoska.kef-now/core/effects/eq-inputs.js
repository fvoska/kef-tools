// One EQ for all inputs (settings.sameEq). The speaker keeps an EQ for every
// input and loads it when that is selected. So what is set here (a control, a
// profile, the result of a calibration) is copied to the others, a moment
// after the last change. Only opening the window copies nothing, nor does a test
// setting of a calibration.
//
// An input's own EQ that would be lost is kept as a profile first.
//
// The copy has the KEF Connect profile's name and id too, so for the speaker
// and for KEF Connect all inputs use one profile.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var http = require("../speaker-http.js")
var profile = require("../eq/profile.js")
var eq = require("./eq.js")
var makeProfile = require("./profiles.js").make

var SETTLED_MS = 1000
// Again for what is not the same yet: the input may be changed meanwhile.
var ROUNDS = 3

function differ(a, b) { return Object.keys(profile.diff(a, b)).length > 0 }
function whole(raw) { return profile.decode(profile.replace({ type: "kefEqProfileV2", raw: {} }, raw)) }

function eqInputsEffect(event$, state$, ports, scheduler) {
  function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }
  function log(level, text) { return Rx.of({ type: E.LOG_LINE, level: level, text: text }) }

  // Our own profiles, for what these inputs lose. One that we have already, or
  // that several of them use, is kept once.
  function keep(state, rows) {
    var kept = []
    rows.forEach(function (row) {
      if (state.profiles.kefConnect.some(function (p) { return profile.shared(row.raw, p.raw) && !differ(row.values, p.values) })) return
      if (state.profiles.list.some(function (p) { return !differ(row.values, p.values) })) return
      var twin = kept.filter(function (k) { return profile.sameProfile(k.raw, row.raw) && !differ(k.values, row.values) })[0]
      if (twin) twin.inputs.push(row.input)
      else kept.push({ raw: row.raw, values: row.values, inputs: [row.input] })
    })
    return Rx.from(kept.map(function (k, i) {
      var names = k.inputs.map(function (x) { return Model.sourceName(x, "") }).join(", ")
      var p = makeProfile(state, ((profile.who(k.raw).name || "EQ") + " (" + names + ")").slice(0, 60), k.values, ports.now())
      return { type: E.PROFILE_ADDED, profile: Object.assign(p, { id: p.id + "-" + i }) }
    }))
  }

  // Gives one input `raw` → "" or why not.
  function give(raw, row) {
    return now(function (s) {
      // Selected in the meantime: then what is on is what counts.
      if (s.speaker.source === row.input) {
        return eq.writeEq(ports, s, whole(raw).values, scheduler, raw).pipe(Rx.map(function (r) { return r.ok ? "" : r.text }))
      }
      var a = s.assumptions.values
      var value = profile.replace({ type: "kefEqProfileV2", raw: row.raw }, raw)
      var body = JSON.stringify({ path: a.eqInputsPath + "/" + row.input, roles: "value", value: value })
      return http.request(ports, s.settings.host, "POST", "/api/setData", profile.withDecimals(body, a.eqDecimalFields)).pipe(
        Rx.map(function (res) { return res.ok ? "" : http.reason(res) + " " + String(res.text || "").slice(0, 150) }))
    })
  }

  // What each input has: [{ input, raw, values }], or null. For the one that is
  // selected that is the EQ that is on.
  function has(s) {
    return eq.readInputs(ports, s).pipe(Rx.mergeMap(function (list) {
      if (!list) return Rx.of(null)
      return eq.readEq(ports, s).pipe(Rx.map(function (r) {
        return list.map(function (row) {
          return row.input === s.speaker.source && r.ok ? { input: row.input, raw: r.profile.raw, values: r.profile.values } : row
        })
      }))
    }))
  }
  function ended(ok, inputs, text) { return { type: E.EQ_COPIED, ok: ok, inputs: inputs, text: text } }

  // raw: the block all inputs are to have. Always ends with eq/copied.
  function copy(raw, round) {
    var wanted = whole(raw)
    function same(row) { return profile.sameProfile(raw, row.raw) && !differ(row.values, wanted.values) }
    return now(function (s) {
      if (!wanted || !sel.connected(s) || s.tune.run) return Rx.of(ended(true, [], ""))
      return has(s).pipe(Rx.mergeMap(function (list) {
        var rows = (list || []).filter(function (row) { return !same(row) })
        if (rows.length === 0) return Rx.concat(list ? Rx.of({ type: E.EQ_INPUTS, list: list }) : Rx.EMPTY, Rx.of(ended(true, [], "")))
        var names = rows.map(function (row) { return row.input })
        // Those with the profile that is on follow it anyway: nothing of theirs is lost.
        var lost = rows.filter(function (row) { return !profile.shared(raw, row.raw) && differ(row.values, wanted.values) })
        var failed = []
        return Rx.concat(
          Rx.of({ type: E.EQ_COPYING, inputs: names }),
          round === 1 ? keep(s, lost) : Rx.EMPTY,
          Rx.from(rows).pipe(
            Rx.concatMap(function (row) {
              return give(raw, row).pipe(Rx.tap(function (why) { if (why !== "") failed.push(row.input + ": " + why) }))
            }),
            Rx.ignoreElements()),
          now(has).pipe(Rx.mergeMap(function (after) {
            // Taken is not applied: the speaker has the last word.
            if (failed.length === 0) (after || []).forEach(function (row) {
              if (names.indexOf(row.input) >= 0 && !same(row)) failed.push(row.input + ": the speaker did not take it")
            })
            var ok = failed.length === 0
            if (!ok && round < ROUNDS) return copy(raw, round + 1)
            return Rx.concat(
              Rx.of({ type: E.EQ_INPUTS, list: after }, ended(ok, names, failed.join("; "))),
              log(ok ? "info" : "error", ok ? "the same EQ for " + names.join(", ") : "the EQ was not copied to every input: " + failed.join("; ")))
          })))
      }))
    })
  }

  // What is on, when something here changed it: { raw, wait }.
  var changed$ = event$.pipe(
    Rx.withLatestFrom(state$),
    Rx.map(function (pair) {
      var e = pair[0]
      var s = pair[1]
      var p = s.eq.profile
      if (e.type === E.UI_EQ_SAME) return p ? { raw: p.raw, wait: 0 } : null
      if (!s.settings.sameEq) return null
      if (e.type === E.EQ_WRITTEN && e.ok && e.profile) return { raw: e.profile.raw, wait: SETTLED_MS }
      if (e.type === E.TUNE_ENDED && e.kind === "calibrate" && !e.failure && p) return { raw: p.raw, wait: SETTLED_MS }
      var on = e.type === E.UI_SETTINGS_CHANGED && e.patch && e.patch.sameEq === true
      return on && p ? { raw: p.raw, wait: 0 } : null
    }),
    Rx.filter(function (x) { return x !== null && profile.isWhole(x.raw) }))

  return changed$.pipe(Rx.switchMap(function (x) {
    return Rx.concat(Rx.timer(x.wait, scheduler).pipe(Rx.ignoreElements()), Rx.defer(function () { return copy(x.raw, 1) }))
  }))
}

module.exports = { eqInputsEffect: eqInputsEffect, SETTLED_MS: SETTLED_MS }
