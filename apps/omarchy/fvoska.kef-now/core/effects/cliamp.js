// The radio station of the cliamp track, which MPRIS does not carry. It is
// read once when cliamp becomes the shown player and each time its title
// changes. While a read runs, other triggers wait for nothing (exhaustMap).
// When cliamp is not shown, the station is "" and nothing runs.
var Rx = require("rxjs")
var E = require("../events.js").E
var Model = require("../../Model.js")
var selectors = require("../selectors.js")

var MAX_STDOUT = 64 * 1024

function cliampEffect(event$, state$, ports) {
  var trigger$ = state$.pipe(
    Rx.map(function (s) { return { from: selectors.fromCliamp(s), title: s.cliamp.title, station: s.cliamp.station } }),
    Rx.distinctUntilChanged(function (a, b) { return a.from === b.from && a.title === b.title }),
    Rx.share()
  )
  var gone$ = trigger$.pipe(Rx.filter(function (t) { return !t.from }))
  var lookup$ = trigger$.pipe(
    Rx.filter(function (t) { return t.from }),
    // A title change while a read runs is dropped (as today: stationProc
    // is not started twice).
    Rx.exhaustMap(function () {
      return ports.run(["cliamp", "status", "--json"], {}).pipe(
        Rx.take(1),
        Rx.map(function (r) { return { type: E.CLIAMP_STATION, name: Model.cliampStation(String(r.stdout || "").slice(0, MAX_STDOUT)) } }),
        // A failed run is no station, as today (empty stdout). The stream
        // must not end: a later trigger runs again.
        Rx.catchError(function () { return Rx.of({ type: E.CLIAMP_STATION, name: "" }) }),
        // cliamp went away while the read ran: its answer is old.
        Rx.takeUntil(gone$)
      )
    })
  )
  // clear$ does not see the first replayed state; harmless, the initial
  // station is "".
  var clear$ = gone$.pipe(
    Rx.filter(function (t) { return t.station !== "" }),
    Rx.map(function () { return { type: E.CLIAMP_STATION, name: "" } })
  )
  return Rx.merge(lookup$, clear$)
}

module.exports = { cliampEffect: cliampEffect }
