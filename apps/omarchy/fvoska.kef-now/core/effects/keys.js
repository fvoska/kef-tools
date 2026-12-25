// The keyboard's volume and media keys. They are ours only while the speaker
// can take them (connected, not in standby); otherwise Omarchy has its own
// bindings back, and a key press never comes here. hypr/bindings.lua defines
// kef_now_keys(on) when the user gave the keys to the plugin; without it the
// command does nothing.
// A Hyprland reload starts a new Lua state with Omarchy's bindings, so the
// answer is given again then.
var Rx = require("rxjs")
var E = require("../events.js").E
var selectors = require("../selectors.js")

function command(on) { return ["hyprctl", "eval", "if kef_now_keys then kef_now_keys(" + (on ? "true" : "false") + ") end"] }

function keysEffect(event$, state$, ports) {
  var on$ = state$.pipe(Rx.map(selectors.acceptsVolumeWrites), Rx.distinctUntilChanged())
  var reloaded$ = event$.pipe(Rx.filter(function (e) { return e.type === E.HYPR_RELOADED }), Rx.startWith(null))
  return Rx.combineLatest([on$, reloaded$]).pipe(
    // Only the newest answer counts.
    Rx.switchMap(function (pair) {
      var on = pair[0]
      return ports.run(command(on), {}).pipe(
        Rx.take(1),
        Rx.map(function (r) {
          // hyprctl can exit 0 on a Lua error: it answers "ok" when it worked.
          if (r.code === 0 && String(r.stdout || "").trim() === "ok")
            return { type: E.LOG_LINE, level: "info", text: on ? "keys: taken for the speaker" : "keys: left to Omarchy" }
          return { type: E.LOG_LINE, level: "warn", text: "keys: hyprctl failed: " + String(r.stdout || "").trim().slice(0, 200) }
        })
      )
    })
  )
}

module.exports = { keysEffect: keysEffect }
