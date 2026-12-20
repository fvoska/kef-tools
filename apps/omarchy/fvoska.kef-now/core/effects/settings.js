// Saves settings.json 200 ms after the last UI change, and once on first run
// (no file yet). A settings/read (a hand edit) while a save waits cancels it:
// the file wins, and the read of our own write starts no new save.
var Rx = require("rxjs")
var E = require("../events.js").E
var toFileText = require("../slices/settings.js").toFileText

var SAVE_DELAY_MS = 200

function settingsEffect(event$, state$, ports, scheduler) {
  return event$.pipe(
    Rx.filter(function (e) {
      return e.type === E.UI_SETTINGS_CHANGED || e.type === E.UI_LIMIT_EDITED || e.type === E.SETTINGS_MISSING || e.type === E.SETTINGS_READ
    }),
    // Same as debounceTime(200), but a read cancels the wait.
    Rx.switchMap(function (e) {
      if (e.type === E.SETTINGS_READ) return Rx.EMPTY
      return Rx.timer(SAVE_DELAY_MS, scheduler).pipe(
        Rx.withLatestFrom(state$),
        Rx.map(function (pair) { return toFileText(pair[1].settings) }))
    }),
    // A save that has started runs to its end, one at a time.
    Rx.concatMap(function (text) {
      return ports.saveSettings(text).pipe(
        Rx.take(1),
        Rx.map(function (ok) { return { type: E.SETTINGS_SAVED, ok: !!ok } }))
    })
  )
}

module.exports = { settingsEffect: settingsEffect, SAVE_DELAY_MS: SAVE_DELAY_MS }
