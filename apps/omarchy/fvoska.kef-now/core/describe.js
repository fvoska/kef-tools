// The log lines one event causes. Pure: it compares the state before and
// after the event. The effect adds the time. Reads the speaker slice
// defensively: it does not exist in every state (a missing slice gives no line).
// The connection's own lines (connecting, connected, lost, a failed read)
// come from its events; a reply of an older connection gives none.
var E = require("./events.js").E
var Model = require("../Model.js")
var selectors = require("./selectors.js")

function trackText(speaker) {
  var np = (speaker && speaker.nowPlaying) || {}
  return [np.state, np.serviceName || np.serviceID, np.title, np.artist]
    .filter(function (x) { return !!x }).join(" · ")
}

function answer(status) { return status ? "HTTP " + status : "no answer" }

// A write as the log shows it: "<path> <roles> <value as JSON>".
function writeText(path, roles, value) { return path + " " + roles + " " + JSON.stringify(value) }

// Lines about our own writes. Volume writes (many a second while a slider
// moves) log only when they fail.
function writeLines(a, event, add) {
  var quiet = event.path === Model.paths.volume
  var what = writeText(event.path, event.roles, event.value)
  if (event.type === E.SPEAKER_WRITE_SENT && !quiet) add("info", "write " + what)
  if (event.type !== E.SPEAKER_WRITE_DONE || !a || event.generation !== a.generation) return
  var reply = answer(event.status) + (event.text ? " " + String(event.text).slice(0, 200) : "")
  if (!event.ok) add("error", "write " + what + " failed: " + reply)
  else if (!quiet) add("info", "  -> " + reply)
}

// Lines about the connection itself, from its events. `before` is true for
// the lines that come before the state's own lines.
function connectionLines(a, next, event, before, add) {
  // A reply of an older connection changed nothing: no line.
  var current = a && event.generation === a.generation
  if (before) {
    if (event.type === E.SPEAKER_SUBSCRIBED && current) add("info", "connected, event queue " + event.queueId)
    if (event.type === E.SPEAKER_LOST && current) {
      if (event.stage === "subscribe")
        add("warn", "subscribe failed: " + event.reason + " " + String(event.text || "").slice(0, 200))
      if (a.connection !== "reconnecting") add("warn", "lost the speaker: " + event.reason)
      else add("info", "still unreachable (" + event.reason + "), next try in " + a.backoff + " s")
    }
    if (event.type === E.SPEAKER_READ_FAILED && current)
      add("warn", "read " + event.path + " failed: " + answer(event.status) + " " + String(event.text || "").slice(0, 200))
  } else if (event.type === E.SPEAKER_CONNECTING && next && next.settings) {
    add("info", "connecting to " + next.settings.host)
  }
}

// Settings lines for changes made in the card or the Settings window (a
// hand edit of the file logs none, as today).
function senderSettingsLines(prev, next, event, add) {
  if (event.type !== E.UI_SETTINGS_CHANGED || !prev || !prev.settings || !next || !next.settings) return
  var a = prev.settings
  var b = next.settings
  if (a.mass.url !== b.mass.url) add("info", "Music Assistant: " + (b.mass.url || "(none)"))
  if (a.mass.player !== b.mass.player) add("info", "Music Assistant player: " + (b.mass.player || "matched by IP"))
  if (a.roon.enabled !== b.roon.enabled) add("info", "Roon " + (b.roon.enabled ? "on" : "off"))
  if (a.roon.address !== b.roon.address) add("info", "Roon Core: " + (b.roon.address || "discovery"))
  if (a.roon.zone !== b.roon.zone) add("info", "Roon zone: " + (b.roon.zone || "named like the speaker"))
  if (a.roon.mediaZone !== b.roon.mediaZone) add("info", "Roon media keys zone: " + (b.roon.mediaZone || "off"))
}

// Music Assistant: a failed players/all, and the answer to a check. Never
// the token.
function massLines(next, event, add) {
  if (!next || !next.mass) return
  if (event.type === E.MASS_FAILED) {
    add("warn", "Music Assistant players/all failed: " + answer(event.status) + " " + String(event.text || "").slice(0, 200))
    if (event.check) add("info", "Music Assistant check: " + next.mass.status)
  }
  if (event.type === E.MASS_FOUND && event.check) {
    var p = next.mass.player
    add("info", "Music Assistant check: " + (p ? p.name + " (" + p.state + ")" : next.mass.status))
  }
}

// Roon: the helper's lines and its exit.
function roonLines(next, event, add) {
  if (!next || !next.roon) return
  if (event.type === E.ROON_EXITED && next.roon.status === "failed")
    add("warn", "Roon helper exited (" + event.code + "); restarting")
  if (event.type !== E.ROON_LINE || !event.event) return
  var e = event.event
  if (e.event === "awaitingApproval") add("info", "Roon: waiting for approval in Roon on " + next.roon.core)
  else if (e.event === "registered") add("info", "Roon: connected to " + next.roon.core)
  else if (e.event === "disconnected") add("warn", "Roon: disconnected: " + next.roon.detail)
  else if (e.event === "log")
    add(e.level === "error" || e.level === "warn" ? e.level : "info", "roon helper: " + String(e.message || "").slice(0, 500))
}

// The EQ: its first read (the whole block, to compare with when testing), our
// changes, and what the user's assumptions.json does.
function eqLines(prev, next, event, add) {
  if (event.type === E.ASSUMPTIONS_READ && next && next.assumptions) {
    var x = next.assumptions
    if (x.changed.length > 0) add("info", "assumptions changed by the user: " + x.changed.map(function (k) { return k + " = " + JSON.stringify(x.values[k]) }).join(", "))
    x.problems.forEach(function (p) { add("warn", "assumptions.json: " + p) })
  }
  if (!prev || !prev.eq || !next || !next.eq) return
  if (event.type === E.EQ_READ && prev.eq.status !== "ready") add("info", "EQ (format " + event.profile.version + "): " + JSON.stringify(event.profile.raw))
  if (event.type === E.EQ_READ_FAILED && prev.eq.status !== next.eq.status) add("warn", "EQ not read: " + event.text)
  if (event.type === E.EQ_WRITING) add("info", "EQ change " + JSON.stringify(event.values))
  if (event.type === E.EQ_WRITTEN) add(event.ok ? "info" : "error", event.ok ? "  -> the speaker has it" : "EQ change failed: " + event.text)
}

// Who feeds the speaker. Only when both states have every slice it needs.
function senderLines(prev, next, add) {
  var has = function (s) { return s && s.speaker && s.settings && s.mass && s.roon && s.sender }
  if (!has(prev) || !has(next)) return
  var b = selectors.sender(next)
  if (b !== selectors.sender(prev)) add("info", "sender: " + (b || "(none)"))
}

function describe(prev, next, event) {
  var out = []
  function add(level, text) { out.push({ level: level, text: text }) }
  var a = prev && prev.speaker
  var b = next && next.speaker

  connectionLines(a, next, event, true, add)

  if (b) {
    var pa = a || {}
    if (b.connection !== pa.connection)
      add("info", "connection: " + b.connection + (b.detail ? " (" + b.detail + ")" : ""))
    if (b.source !== pa.source) add("info", "input: " + b.source)
    if (b.status !== pa.status) add("info", "status: " + b.status)
    if (b.muted !== pa.muted) add("info", "mute: " + (b.muted ? "on" : "off"))
    var t = trackText(b)
    if (t !== trackText(a)) add("info", "now playing: " + (t || "(nothing)"))
    if (b.lastError !== pa.lastError && b.lastError) add("error", "shown in the card: " + b.lastError)
  }
  // Who the card shows, and cliamp's own state. Only when both states have
  // all the slices (a partial state gives no line).
  if (prev && next && prev.cliamp && next.cliamp && prev.speaker && next.speaker && prev.settings && next.settings) {
    var oa = selectors.origin(prev)
    var ob = selectors.origin(next)
    if (oa !== ob) add("info", "showing: " + (ob === "cliamp" ? "cliamp" : "the speaker"))
    if (prev.cliamp.state !== next.cliamp.state) add("info", "cliamp: " + (next.cliamp.state || "gone"))
  }
  // After the state's lines, as today: "mute: on", then "write …".
  writeLines(a, event, add)

  if ((event.type === E.SETTINGS_READ || event.type === E.SETTINGS_MISSING) && next && next.settings) {
    var s = next.settings
    add("info", "settings: step " + s.volumeStep + ", limits " + s.limitMin + ".." + s.limitMax
      + ", cliamp " + (s.cliamp ? "on" : "off") + ", bar cover " + (s.barCover ? "on" : "off"))
  }
  if (prev && prev.settings && next && next.settings && prev.settings.host !== next.settings.host)
    add("info", "speaker " + (next.settings.host || "(none)"))

  senderSettingsLines(prev, next, event, add)
  massLines(next, event, add)
  roonLines(next, event, add)
  senderLines(prev, next, add)
  eqLines(prev, next, event, add)

  connectionLines(a, next, event, false, add)
  return out
}

module.exports = { describe: describe, writeText: writeText, trackText: trackText }
