// The log lines one event causes. Pure: it compares the state before and
// after the event. The effect adds the time. Reads the speaker slice
// defensively: it does not exist in every state (a missing slice gives no line).
var E = require("./events.js").E

function trackText(speaker) {
  var np = (speaker && speaker.nowPlaying) || {}
  return [np.state, np.serviceName || np.serviceID, np.title, np.artist]
    .filter(function (x) { return !!x }).join(" · ")
}

function describe(prev, next, event) {
  var out = []
  function add(level, text) { out.push({ level: level, text: text }) }
  var a = prev && prev.speaker
  var b = next && next.speaker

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

  if ((event.type === E.SETTINGS_READ || event.type === E.SETTINGS_MISSING) && next && next.settings) {
    var s = next.settings
    add("info", "settings: step " + s.volumeStep + ", limits " + s.limitMin + ".." + s.limitMax
      + ", cliamp " + (s.cliamp ? "on" : "off") + ", bar cover " + (s.barCover ? "on" : "off"))
  }
  return out
}

module.exports = { describe: describe }
