// The log file: the newest 2000 lines, kept in this effect (not in the
// state). Lines come from describe() after each event, and from log/line
// events. The file is written 1000 ms after the last line, but not before
// log/loaded (the old file would be lost). ui/openLog and ui/copyLog write
// it at once, then open or copy it. A save that gives no answer in
// SAVE_TIMEOUT_MS failed (log/saved, ok false), so the next save can start.
var Rx = require("rxjs")
var E = require("../events.js").E
var describe = require("../describe.js").describe

var LOG_LIMIT = 2000
var FLUSH_DELAY_MS = 1000
var MAX_LINE = 600
var SAVE_TIMEOUT_MS = 5000

function pad(n, w) { var t = String(n); while (t.length < (w || 2)) t = "0" + t; return t }

// Local time, "YYYY-MM-DD HH:MM:SS.mmm".
function stamp(ms) {
  var d = new Date(ms)
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " "
    + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) + "." + pad(d.getMilliseconds(), 3)
}

function formatLine(ms, level, msg) {
  var text = String(msg).replace(/[\r\n]+/g, " ").slice(0, MAX_LINE)
  return { text: text, line: stamp(ms) + " " + (String(level) + "     ").slice(0, 5) + " " + text }
}

function fileText(lines) { return lines.join("\n") + (lines.length ? "\n" : "") }

function logEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    // The state before and after each event: the store sets the state, then
    // gives the event out.
    var track = { prev: null, cur: null, moved: false }
    var states$ = state$.pipe(Rx.map(function (s) {
      return { state: s }
    }))
    var events$ = event$.pipe(Rx.map(function (e) { return { event: e } }))

    var actions$ = Rx.merge(states$, events$).pipe(
      Rx.mergeMap(function (item) {
        if (item.state) {
          // The first state (the replay on subscribe) has no before: it is its own.
          if (track.cur === null) {
            track.prev = item.state
            track.moved = false
          } else {
            track.prev = track.cur
            track.moved = true
          }
          track.cur = item.state
          return Rx.EMPTY
        }
        var e = item.event
        var prev = track.moved ? track.prev : track.cur
        track.moved = false
        var acts = describe(prev, track.cur, e).map(function (l) { return { kind: "line", level: l.level, text: l.text } })
        if (e.type === E.LOG_LINE) acts.push({ kind: "line", level: e.level || "info", text: e.text })
        else if (e.type === E.LOG_LOADED) acts.push({ kind: "loaded", text: e.text })
        else if (e.type === E.UI_OPEN_LOG) acts.push({ kind: "line", level: "info", text: "log opened in the editor" }, { kind: "open" })
        else if (e.type === E.UI_COPY_LOG) acts.push({ kind: "line", level: "info", text: "log copied to the clipboard" }, { kind: "copy" })
        return Rx.from(acts)
      })
    )

    // The buffer, after each action.
    var buffer$ = actions$.pipe(
      Rx.scan(function (acc, a) {
        var lines = acc.lines
        var loaded = acc.loaded
        if (a.kind === "line") {
          var f = formatLine(ports.now(), a.level, a.text)
          if (a.level === "error" || a.level === "warn") ports.warn("kef-now: " + f.text)
          lines = lines.concat([f.line])
          if (lines.length > LOG_LIMIT) lines = lines.slice(lines.length - LOG_LIMIT)
        } else if (a.kind === "loaded" && !loaded) {
          var old = String(a.text || "").split("\n").filter(function (l) { return l !== "" })
          lines = old.concat(lines).slice(-LOG_LIMIT)
          loaded = true
        }
        return { lines: lines, loaded: loaded, action: a }
      }, { lines: [], loaded: false, action: null })
    )

    // Save requests. A new line restarts the wait; open and copy save now
    // (and drop the wait). Before log/loaded nothing is written.
    var requests$ = buffer$.pipe(
      Rx.switchMap(function (b) {
        var kind = b.action.kind
        if (kind === "open" || kind === "copy")
          return Rx.of({ text: fileText(b.lines), loaded: b.loaded, then: kind })
        if (!b.loaded) return Rx.EMPTY
        return Rx.timer(FLUSH_DELAY_MS, scheduler).pipe(
          Rx.map(function () { return { text: fileText(b.lines), loaded: true, then: null } }))
      })
    )

    // One save at a time; one that has started runs to its end (or its timeout).
    return requests$.pipe(
      Rx.concatMap(function (r) {
        var saved$ = r.loaded
          ? ports.saveLog(r.text).pipe(
            Rx.take(1),
            Rx.timeout({ first: SAVE_TIMEOUT_MS, scheduler: scheduler, with: function () { return Rx.of(false) } }),
            Rx.map(function (ok) { return !!ok }))
          : Rx.of(true)
        return saved$.pipe(Rx.mergeMap(function (ok) {
          var out = []
          if (r.loaded) out.push({ type: E.LOG_SAVED, ok: ok })
          if (!ok) ports.warn("kef-now: could not write " + ports.paths.logPath)
          if (r.then === "open") {
            ports.launch(["omarchy", "launch", "editor", ports.paths.logPath])
          } else if (r.then === "copy") {
            return Rx.concat(Rx.from(out),
              ports.run(["sh", "-c", "wl-copy < \"$1\"", "kef-now", ports.paths.logPath]).pipe(
                Rx.take(1),
                Rx.mergeMap(function (res) {
                  return res.code === 0 ? Rx.EMPTY
                    : Rx.of({ type: E.LOG_LINE, level: "warn", text: "wl-copy failed (exit " + res.code + ")" })
                })))
          }
          return Rx.from(out)
        }))
      })
    )
  })
}

module.exports = { logEffect: logEffect, LOG_LIMIT: LOG_LIMIT, FLUSH_DELAY_MS: FLUSH_DELAY_MS, SAVE_TIMEOUT_MS: SAVE_TIMEOUT_MS }
