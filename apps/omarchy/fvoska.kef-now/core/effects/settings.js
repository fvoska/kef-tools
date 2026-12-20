// Saves settings.json 200 ms after the last UI change, and once on first run
// (no file yet). A settings/read (a hand edit) while a save waits cancels it:
// the file wins. The read of our own last save (the same text) is not a hand
// edit: it changes nothing, cancels nothing and starts no new save.
// A save that gives no answer in SAVE_TIMEOUT_MS failed (settings/saved, ok
// false), so the next save can start.
var Rx = require("rxjs")
var E = require("../events.js").E
var toFileText = require("../slices/settings.js").toFileText

var SAVE_DELAY_MS = 200
var SAVE_TIMEOUT_MS = 5000

// After the reducer: the read of our own last save left savedText as it was.
function isHandEdit(text, settings) { return settings.savedText === "" || text !== settings.savedText }

function settingsEffect(event$, state$, ports, scheduler) {
  return event$.pipe(
    Rx.withLatestFrom(state$),
    Rx.filter(function (pair) {
      var e = pair[0]
      if (e.type === E.SETTINGS_READ) return isHandEdit(e.text, pair[1].settings)
      return e.type === E.UI_SETTINGS_CHANGED || e.type === E.UI_LIMIT_EDITED || e.type === E.SETTINGS_MISSING
    }),
    Rx.map(function (pair) { return pair[0] }),
    // Same as debounceTime(200), but a read cancels the wait.
    Rx.switchMap(function (e) {
      if (e.type === E.SETTINGS_READ) return Rx.EMPTY
      return Rx.timer(SAVE_DELAY_MS, scheduler).pipe(
        Rx.withLatestFrom(state$),
        Rx.map(function (pair) { return toFileText(pair[1].settings) }))
    }),
    // A save that has started runs to its end (or its timeout), one at a time.
    Rx.concatMap(function (text) {
      return ports.saveSettings(text).pipe(
        Rx.take(1),
        Rx.timeout({ first: SAVE_TIMEOUT_MS, scheduler: scheduler, with: function () { return Rx.of(false) } }),
        Rx.map(function (ok) { return { type: E.SETTINGS_SAVED, ok: !!ok, text: text } }))
    })
  )
}

module.exports = { settingsEffect: settingsEffect, SAVE_DELAY_MS: SAVE_DELAY_MS, SAVE_TIMEOUT_MS: SAVE_TIMEOUT_MS }
