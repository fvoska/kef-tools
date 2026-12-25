// Is roon-mpris.service installed? It is optional and set up apart from the
// plugin (README, "Media keys for another Roon zone"). Asked each time the
// Settings window opens; without it the media keys zone would do nothing, so
// the window does not show it.
var Rx = require("rxjs")
var E = require("../events.js").E

var COMMAND = ["systemctl", "--user", "is-enabled", "roon-mpris.service"]

function mediaServiceEffect(event$, state$, ports) {
  return event$.pipe(
    Rx.filter(function (e) { return e.type === E.UI_SETTINGS_OPEN }),
    Rx.switchMap(function () { return ports.run(COMMAND, {}).pipe(Rx.take(1)) }),
    // "disabled", "not-found" or no answer: it does not run.
    Rx.map(function (r) { return { type: E.MEDIA_SERVICE_READ, enabled: String(r.stdout || "").trim() === "enabled" } })
  )
}

module.exports = { mediaServiceEffect: mediaServiceEffect }
