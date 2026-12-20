// Transport, seek and the sender's mute (today's Service.qml playPause /
// next / previous / viaSender / viaRoon / viaMass / seekTo / toggleMute /
// holdSender).
//
// play/pause, next and previous go to cliamp while it feeds the speaker,
// else to the sender (Roon or Music Assistant) while it feeds the speaker
// over AirPlay, else to the speaker. With Music Assistant set up, it is
// asked again first (mass/refreshWanted; the route waits for the next
// mass/found or mass/failed, at most 5000 ms), because `sender` follows its
// player. A failed sender command falls back to the speaker.
//
// Seek: only when the card can seek, clamped to the track. To cliamp, Roon
// or Music Assistant; the position shows at once (positionSet), and Music
// Assistant is asked again 2500 ms later (mass/seekSent).
//
// Mute (selectors.muteRoute "roon" or "mass"): to the sender, shown at once,
// the old one again on failure. The speaker's path is in effects/writes.js.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var sel = require("../selectors.js")
var writes = require("./writes.js")
var mass = require("./mass.js")
var roon = require("./roon.js")

var REFRESH_WAIT_MS = 5000

var LABELS = { play_pause: "play/pause", next: "next", previous: "previous" }
var CLIAMP = {
  play_pause: { name: "togglePlaying", can: "canToggle" },
  next: { name: "next", can: "canNext" },
  previous: { name: "previous", can: "canPrevious" }
}

function line(level, text) { return { type: E.LOG_LINE, level: level, text: text } }
function answer(status) { return status ? "HTTP " + status : "no answer" }
function massError(res) { return answer(res.status) + " " + String(res.text || "").slice(0, 200) }

// A port call that fails gives a failed reply, never an error.
function safe(obs$, failed) {
  return Rx.defer(function () { return obs$() }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty(failed),
    Rx.catchError(function (err) { return Rx.of(Object.assign({}, failed, { status: String(err) })) }))
}
function massCall(ports, state, command, args) {
  return safe(function () { return mass.massRequest(ports, state, command, args) },
    { ok: false, status: 0, json: null, text: "", serverMs: NaN })
}
function roonCall(ports, state, event$, scheduler, cmd) {
  return safe(function () { return roon.roonSend(ports, state, event$, scheduler, cmd) }, { ok: false, status: "no answer" })
}

function transportEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    function on(type) {
      return event$.pipe(Rx.filter(function (e) { return e.type === type }), Rx.withLatestFrom(state$))
    }
    function now(fn) { return state$.pipe(Rx.take(1), Rx.mergeMap(fn)) }

    // The speaker's own transport: what it reports it can do.
    function speaker(command) {
      return now(function (s) {
        var np = s.speaker.nowPlaying
        var t = Model.transport(np)
        if (command === "play_pause") {
          var cmd = Model.playPauseCommand(np)
          return Rx.concat(
            Rx.of(line("info", "play/pause -> speaker (" + (t.playPause ? cmd : "not available") + ")")),
            t.playPause ? writes.write(s, ports, Model.paths.playerControl, "activate", Model.control(cmd), false) : Rx.EMPTY)
        }
        var can = command === "next" ? t.next : t.previous
        return Rx.concat(
          Rx.of(line("info", command + " -> speaker" + (can ? "" : " (not available)"))),
          can ? writes.write(s, ports, Model.paths.playerControl, "activate", Model.control(command), false) : Rx.EMPTY)
      })
    }

    function viaRoon(command, s, zone) {
      return Rx.concat(
        Rx.of(line("info", command + " -> Roon (" + zone.name + ", " + zone.state + ")")),
        roonCall(ports, s, event$, scheduler, { cmd: "control", zone: zone.id, control: Model.roonControl(command) }).pipe(
          Rx.mergeMap(function (res) {
            if (res.ok) return Rx.of(line("info", "  -> " + res.status))
            return Rx.concat(Rx.of(line("error", "Roon " + command + " failed: " + res.status)), speaker(command))
          })))
    }

    // To the player's active queue when it has one (an idle queue resumes on
    // play_pause, docs/api/senders.md M6), else to the player.
    function viaMass(command, s, p) {
      var viaQueue = !!p.queueId
      return Rx.concat(
        Rx.of(line("info", command + " -> Music Assistant (" + p.name + ", " + p.state + ", " + (viaQueue ? "queue" : "player") + ")")),
        massCall(ports, s, viaQueue ? "player_queues/" + command : "players/cmd/" + command,
          viaQueue ? { queue_id: p.queueId } : { player_id: p.id }).pipe(
          Rx.mergeMap(function (res) {
            if (res.ok) return Rx.of(line("info", "  -> " + (res.status ? "HTTP " + res.status : "ok")))
            return Rx.concat(Rx.of(line("error", "Music Assistant " + command + " failed: " + massError(res))), speaker(command))
          })))
    }

    // The sender that feeds the speaker (not one that merely has something
    // paused: a paused Roon zone would start on `next` while MA plays).
    function route(command, s) {
      var to = sel.sender(s)
      var zone = sel.roonZone(s)
      var p = s.mass.player
      var maText = p ? p.state : (sel.massConfigured(s) ? s.mass.status : "-")
      var head = Rx.of(line("info", command + ": Roon " + (zone ? zone.state : "-") + ", Music Assistant " + maText
        + " -> " + (to || "speaker")))
      if (to === "roon" && zone) return Rx.concat(head, viaRoon(command, s, zone))
      if (to === "mass" && p) return Rx.concat(head, viaMass(command, s, p))
      return Rx.concat(head, speaker(command))
    }

    function viaSender(command, s) {
      if (!Model.senderTakesTransport(s.speaker.source, s.speaker.nowPlaying, "playing")) return speaker(command)
      if (!sel.massConfigured(s)) return route(command, s)
      // Fresh MA state first. Listen before asking.
      var answered$ = Rx.race(
        event$.pipe(Rx.filter(function (e) { return e.type === E.MASS_FOUND || e.type === E.MASS_FAILED })),
        Rx.timer(REFRESH_WAIT_MS, scheduler)
      ).pipe(Rx.take(1), Rx.mergeMap(function () { return now(function (fresh) { return route(command, fresh) }) }))
      return Rx.merge(answered$, Rx.of({ type: E.MASS_REFRESH_WANTED }))
    }

    function transportCommand(type, cmd) {
      return on(type).pipe(Rx.mergeMap(function (pair) {
        var s = pair[1]
        if (sel.fromCliamp(s)) {
          var c = CLIAMP[cmd]
          if (s.cliamp[c.can]) {
            try { ports.cliamp.command(c.name) } catch (err) {
              return Rx.of(line("info", LABELS[cmd] + " -> cliamp"), line("error", "cliamp " + c.name + " failed: " + err))
            }
          }
          return Rx.of(line("info", LABELS[cmd] + " -> cliamp"))
        }
        return viaSender(cmd, s)
      }))
    }

    var seek$ = on(E.UI_SEEK).pipe(Rx.mergeMap(function (pair) {
      var s = pair[1]
      var pb = sel.playback(s)
      var ms = Number(pair[0].ms)
      if (!pb.canSeek || !isFinite(ms)) return Rx.EMPTY
      var target = Math.max(0, Math.min(ms, pb.durationMs))
      if (pb.origin === "cliamp") {
        try { ports.cliamp.command("setPosition", target / 1000) } catch (err) {
          return Rx.of(line("error", "cliamp setPosition failed: " + err))
        }
        return Rx.EMPTY
      }
      var seconds = Math.round(target / 1000)
      var to = sel.sender(s)
      var zone = sel.roonZone(s)
      var p = s.mass.player
      if (to === "roon" && zone) {
        return Rx.concat(
          Rx.of(line("info", "seek " + seconds + " s -> Roon (" + zone.name + ")"),
            // The bar does not snap back meanwhile.
            { type: E.ROON_POSITION_SET, sec: seconds, at: ports.now() }),
          roonCall(ports, s, event$, scheduler, { cmd: "seek", zone: zone.id, seconds: seconds }).pipe(
            Rx.mergeMap(function (res) { return res.ok ? Rx.EMPTY : Rx.of(line("error", "Roon seek failed: " + res.status)) })))
      }
      if (to === "mass" && p) {
        return Rx.concat(
          Rx.of(line("info", "seek " + seconds + " s -> Music Assistant (" + p.name + ")"),
            { type: E.MASS_POSITION_SET, ms: target, at: ports.now() }),
          massCall(ports, s, "players/cmd/seek", { player_id: p.id, position: seconds }).pipe(
            Rx.mergeMap(function (res) {
              var sent = { type: E.MASS_SEEK_SENT }
              return res.ok ? Rx.of(sent) : Rx.of(line("error", "Music Assistant seek failed: " + massError(res)), sent)
            })))
      }
      return Rx.EMPTY
    }))

    // AirPlay carries the sender's mute, and the sender would put its own
    // back over the speaker's: the mute goes to the sender.
    var mute$ = on(E.UI_MUTE_TOGGLE).pipe(Rx.mergeMap(function (pair) {
      var s = pair[1]
      var to = sel.muteRoute(s)
      if (to !== "roon" && to !== "mass") return Rx.EMPTY
      var target = !s.speaker.muted
      var verb = target ? "mute" : "unmute"
      var sent = [{ type: E.SENDER_MUTE_SENT, muted: target }]
      if (pair[0].osd) sent.push({ type: E.OSD_SHOWN })
      var failed = { type: E.SENDER_MUTE_FAILED, muted: target }
      if (to === "roon") {
        var zone = sel.roonZone(s)
        return Rx.concat(
          Rx.of(line("info", verb + " -> Roon (" + zone.name + ")")),
          Rx.from(sent),
          roonCall(ports, s, event$, scheduler, { cmd: "mute", zone: zone.id, muted: target }).pipe(
            Rx.mergeMap(function (res) {
              return res.ok ? Rx.EMPTY : Rx.of(line("error", "Roon mute failed: " + res.status), failed)
            })))
      }
      var p = s.mass.player
      return Rx.concat(
        Rx.of(line("info", verb + " -> Music Assistant (" + p.name + ")")),
        Rx.from(sent),
        massCall(ports, s, "players/cmd/volume_mute", { player_id: p.id, muted: target }).pipe(
          Rx.mergeMap(function (res) {
            return res.ok ? Rx.EMPTY : Rx.of(line("error", "Music Assistant mute failed: " + massError(res)), failed)
          })))
    }))

    // While the speaker plays, the sender is held: it stays through a pause.
    var held$ = state$.pipe(
      Rx.filter(function (s) { return sel.playing(s) && sel.sender(s) !== s.sender.held }),
      Rx.map(function (s) { return { type: E.SENDER_HELD, sender: sel.sender(s) } }))

    return Rx.merge(
      transportCommand(E.UI_PLAY_PAUSE, "play_pause"), transportCommand(E.UI_NEXT, "next"), transportCommand(E.UI_PREVIOUS, "previous"),
      seek$, mute$, held$)
  })
}

module.exports = { transportEffect: transportEffect, REFRESH_WAIT_MS: REFRESH_WAIT_MS }
