// Writes to the speaker (today's Service.qml write / setVolume / flushVolume /
// revertVolume / toggleMute / togglePower / selectSource / stepVolume /
// showOsd). A write gives speaker/writeSent, then speaker/writeDone with the
// reply; both carry the connection's generation. While not connected a
// write sends nothing and logs a warn line.
//
// Volume: one write in flight; the newest value is written next, 100 ms
// after the reply. A failed volume write reads the volume again.
// Mute: the speaker's path only (selectors.muteRoute is "speaker"); the mute
// for Roon and Music Assistant is in effects/transport.js.
// Inputs: a successful switch holds the input row for 2000 ms.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var http = require("../speaker-http.js")
var speakerSlice = require("../slices/speaker.js")
var writeText = require("../describe.js").writeText

var VOLUME_GAP_MS = 100
var SOURCE_COOLDOWN_MS = 2000

var P = Model.paths

function line(level, text) { return { type: E.LOG_LINE, level: level, text: text } }

// One write, from the state at the time it is sent.
function write(state, ports, path, roles, value, trackEcho) {
  if (!sel.connected(state)) return Rx.of(line("warn", "write skipped, not connected: " + writeText(path, roles, value)))
  var w = { generation: state.speaker.generation, path: path, roles: roles, value: value, trackEcho: !!trackEcho }
  return Rx.concat(
    Rx.of(Object.assign({ type: E.SPEAKER_WRITE_SENT, at: ports.now() }, w)),
    http.setData(ports, state.settings.host, path, roles, value).pipe(Rx.map(function (res) {
      return Object.assign({ type: E.SPEAKER_WRITE_DONE, ok: !!res.ok, status: res.status || 0, text: String(res.text || "") }, w)
    })))
}

// Values in, one writeOne(value) at a time; while one runs (and for gapMs
// after it), only the newest value waits, and it goes next.
function coalesce(values$, writeOne, gapMs, scheduler) {
  return new Rx.Observable(function (out) {
    var waiting = false
    var value = null
    var running = false
    var closed = false
    var current = null
    function flush() {
      if (!waiting || running || closed) return
      var v = value
      waiting = false
      value = null
      running = true
      var sub = Rx.concat(writeOne(v), Rx.timer(gapMs, scheduler).pipe(Rx.ignoreElements())).subscribe({
        next: function (e) { out.next(e) },
        error: function (err) { out.error(err) },
        complete: function () { running = false; current = null; flush() }
      })
      if (running) current = sub
    }
    var source = values$.subscribe({
      next: function (v) { value = v; waiting = true; flush() },
      error: function (err) { out.error(err) }
    })
    return function () {
      closed = true
      source.unsubscribe()
      if (current) current.unsubscribe()
    }
  })
}

function writesEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    function on(type) {
      return event$.pipe(Rx.filter(function (e) { return e.type === type }), Rx.withLatestFrom(state$))
    }
    function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }

    var volume$ = coalesce(
      on(E.UI_VOLUME_SET).pipe(
        Rx.map(function (pair) { return speakerSlice.clampVolume(pair[0].value, pair[1].speaker.maxVolume) }),
        Rx.filter(function (v) { return v !== null })),
      function (v) {
        return now(function (s) { return write(s, ports, P.volume, "value", Model.i32(v), true) })
      },
      VOLUME_GAP_MS, scheduler)

    // A failed volume write of the current connection: show what the speaker
    // has. Not a speaker/read: the value is the speaker's own, never an echo.
    var revert$ = event$.pipe(
      Rx.filter(function (e) { return e.type === E.SPEAKER_WRITE_DONE && !e.ok && e.path === P.volume }),
      Rx.withLatestFrom(state$),
      Rx.filter(function (pair) { return pair[0].generation === pair[1].speaker.generation }),
      Rx.mergeMap(function (pair) {
        var generation = pair[0].generation
        return http.getData(ports, pair[1].settings.host, P.volume).pipe(Rx.mergeMap(function (res) {
          if (!res.ok) return Rx.EMPTY
          return Rx.of({ type: E.SPEAKER_VOLUME_REVERTED, generation: generation, value: Model.unwrap(res.json) })
        }))
      }))

    var step$ = on(E.UI_VOLUME_STEP).pipe(Rx.mergeMap(function (pair) {
      var s = pair[1]
      if (!sel.acceptsVolumeWrites(s)) return Rx.EMPTY
      var target = Model.stepVolume(s.speaker.volume, pair[0].direction, s.settings.volumeStep, s.speaker.maxVolume,
        s.settings.limitMin >= 0 ? s.settings.limitMin : null, s.settings.limitMax >= 0 ? s.settings.limitMax : null)
      return Rx.of({ type: E.UI_VOLUME_SET, value: target }, { type: E.OSD_SHOWN })
    }))

    var mute$ = on(E.UI_MUTE_TOGGLE).pipe(Rx.mergeMap(function (pair) {
      var s = pair[1]
      if (sel.muteRoute(s) !== "speaker") return Rx.EMPTY
      var out$ = write(s, ports, P.mute, "value", Model.boolEnvelope(!s.speaker.muted), true)
      if (!pair[0].osd) return out$
      // The OSD after the mute shows (on writeSent).
      return out$.pipe(Rx.mergeMap(function (ev) {
        return ev.type === E.SPEAKER_WRITE_SENT ? Rx.of(ev, { type: E.OSD_SHOWN }) : Rx.of(ev)
      }))
    }))

    // On by writing speakerStatus, off by selecting the standby source, as
    // the KEF Connect app does. The new status arrives through the queue.
    var power$ = on(E.UI_POWER).pipe(Rx.mergeMap(function (pair) {
      var s = pair[1]
      var wake = sel.standby(s)
      return Rx.concat(
        Rx.of(line("info", "power: " + (wake ? "wake" : "standby"))),
        wake
          ? write(s, ports, P.speakerStatus, "value", Model.statusEnvelope("powerOn"), false)
          : write(s, ports, P.physicalSource, "value", Model.sourceEnvelope("standby"), false))
    }))

    // Switching inputs in quick succession confuses the speaker: see the
    // cooldown below. Selecting an input in standby wakes it.
    var select$ = on(E.UI_SOURCE_SELECT).pipe(Rx.mergeMap(function (pair) {
      var raw = pair[0].raw
      var s = pair[1]
      if (raw === s.speaker.source && !sel.standby(s)) return Rx.EMPTY
      if (s.speaker.switchingSource || !Model.isSelectableSource(raw)) return Rx.EMPTY
      return Rx.concat(
        Rx.of(line("info", "select input: " + raw)),
        write(s, ports, P.physicalSource, "value", Model.sourceEnvelope(raw), false))
    }))

    var cooldown$ = event$.pipe(
      Rx.filter(speakerSlice.startsCooldown),
      Rx.switchMap(function () { return Rx.timer(SOURCE_COOLDOWN_MS, scheduler) }),
      Rx.map(function () { return { type: E.SPEAKER_SOURCE_COOLDOWN_ENDED } }))

    // The OS volume is bypassed, so Omarchy's own OSD shows the speaker's level.
    var osd$ = on(E.OSD_SHOWN).pipe(
      Rx.tap(function (pair) { ports.osd(sel.osdPayload(pair[1])) }),
      Rx.ignoreElements())

    return Rx.merge(volume$, revert$, step$, mute$, power$, select$, cooldown$, osd$)
  })
}

module.exports = { writesEffect: writesEffect, write: write, VOLUME_GAP_MS: VOLUME_GAP_MS, SOURCE_COOLDOWN_MS: SOURCE_COOLDOWN_MS }
