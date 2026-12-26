// Saves eq-profiles.json after each change, makes a profile of the EQ as it
// is, and applies one, or the user's own EQ from before a calibration. A
// damaged file is copied when it is read, before anything overwrites it.
var Rx = require("rxjs")
var E = require("../events.js").E
var eqSlice = require("../slices/eq.js")
var profilesSlice = require("../slices/profiles.js")
var session = require("../tune/session.js")
var changeable = require("../eq/controls.js").changeable

var SAVE_TIMEOUT_MS = 5000

// A profile of `values`, with the curves of the measurement when it knows them.
function make(state, name, values, now) {
  var m = session.measured(state, values)
  return {
    id: "p" + now + "-" + state.profiles.list.length, name: name, at: now, values: values,
    target: m ? m.target : null, rms: m ? { before: m.before.rms, after: m.after.rms } : null,
    curves: m ? { before: m.before.db, after: m.after.db } : null
  }
}

function profilesEffect(event$, state$, ports, scheduler) {
  function on(type) {
    return event$.pipe(Rx.filter(function (e) { return e.type === type }), Rx.withLatestFrom(state$))
  }
  var save$ = event$.pipe(
    Rx.filter(function (e) {
      return e.type === E.PROFILE_ADDED || e.type === E.UI_PROFILE_RENAME || e.type === E.UI_PROFILE_DELETE
    }),
    Rx.withLatestFrom(state$),
    Rx.concatMap(function (pair) {
      return ports.saveProfiles(profilesSlice.toFileText(pair[1].profiles)).pipe(
        Rx.take(1), Rx.timeout({ first: SAVE_TIMEOUT_MS, scheduler: scheduler, with: function () { return Rx.of(false) } }),
        Rx.mergeMap(function (ok) {
          return ok ? Rx.EMPTY : Rx.of({ type: E.LOG_LINE, level: "error", text: "the EQ profiles could not be saved" })
        }))
    }))
  var add$ = on(E.UI_PROFILE_SAVE).pipe(Rx.mergeMap(function (pair) {
    var s = pair[1]
    var name = profilesSlice.cleanName(pair[0].name)
    if (name === "" || !s.eq.profile || s.tune.run) return Rx.EMPTY
    return Rx.of({ type: E.PROFILE_ADDED, profile: make(s, name, eqSlice.shown(s.eq), ports.now()) })
  }))
  var copy$ = on(E.UI_PROFILE_COPY).pipe(Rx.mergeMap(function (pair) {
    var name = profilesSlice.cleanName(pair[0].name)
    return name === "" ? Rx.EMPTY : Rx.of({ type: E.PROFILE_ADDED, profile: make(pair[1], name, pair[0].values, ports.now()) })
  }))
  var apply$ = on(E.UI_PROFILE_APPLY).pipe(Rx.mergeMap(function (pair) {
    var p = pair[1].profiles.list.filter(function (x) { return x.id === pair[0].id })[0]
    return p ? Rx.of({ type: E.UI_EQ_SET, values: p.values }) : Rx.EMPTY
  }))
  var putBack$ = on(E.UI_TUNE_PUT_BACK).pipe(Rx.mergeMap(function (pair) {
    var m = pair[1].tune.session
    return m ? Rx.of({ type: E.UI_EQ_SET, values: changeable(m.original) }) : Rx.EMPTY
  }))
  var keep$ = on(E.PROFILES_READ).pipe(
    Rx.filter(function (pair) { return pair[1].profiles.damaged }),
    Rx.mergeMap(function () {
      var file = ports.paths.config + "/eq-profiles"
      return ports.run(["cp", "--", file + ".json", file + ".damaged.json"], {})
    }),
    Rx.map(function () { return { type: E.LOG_LINE, level: "error", text: "eq-profiles.json is damaged; kept as eq-profiles.damaged.json" } }))
  return Rx.merge(save$, add$, copy$, apply$, putBack$, keep$)
}

module.exports = { profilesEffect: profilesEffect, make: make }
