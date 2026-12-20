// The speaker slice: the connection to the speaker and what it last told us.
// Each connection has a generation (from speaker/connecting or speaker/idle);
// a reply whose generation is not the current one is from an older
// connection and changes nothing. Our own writes (effects/writes.js) show at
// once: the volume on ui/volumeSet, the mute when its write is sent; a failed
// write puts the mute back, and a failed volume write is read again.
var Model = require("../../Model.js")
var E = require("../events.js").E

var ECHO_TTL_MS = 2000
var MAX_BACKOFF_S = 15

function initial() {
  return {
    connection: "idle", detail: "", generation: 0, queueId: "", backoff: 1,
    volume: 0, maxVolume: 100, muted: false,
    source: "unknown", medium: "unknown", status: "",
    nowPlaying: Model.emptyNowPlaying(), loadedNowPlaying: false,
    playTime: { ms: 0, at: 0 }, deviceName: "", lastError: "", switchingSource: false,
    echoes: {}
  }
}

function set(slice, patch) {
  for (var k in patch) {
    if (patch[k] !== slice[k]) return Object.assign({}, slice, patch)
  }
  return slice
}

// A volume to show and write: whole, 0 … maxVolume. null if not a number.
function clampVolume(value, maxVolume) {
  var n = Number(value)
  if (value === null || value === "" || !isFinite(n)) return null
  return Math.min(Math.max(Math.round(n), 0), maxVolume)
}

// The volume a ui/volumeSet asks for, or null. With withinLimits (the card's
// slider) it also stays within the volume limits; IPC setVolume does not.
function volumeFor(event, state) {
  var v = clampVolume(event.value, state.speaker.maxVolume)
  if (v === null || !event.withinLimits) return v
  var st = state.settings
  return Model.clampToLimits(v, state.speaker.maxVolume,
    st.limitMin >= 0 ? st.limitMin : null, st.limitMax >= 0 ? st.limitMax : null)
}

// A successful write of a selectable input (not standby, which is power off)
// holds the input row until speaker/sourceCooldownEnded.
function startsCooldown(event) {
  var v = event.value || {}
  return event.type === E.SPEAKER_WRITE_DONE && !!event.ok && event.path === Model.paths.physicalSource
    && Model.isSelectableSource(v.kefPhysicalSource)
}

function trackEcho(event) { return !!event.trackEcho && event.roles === "value" }

function addEcho(echoes, path, value, at) {
  var out = Object.assign({}, echoes)
  out[path] = (echoes[path] || []).concat([{ value: value, at: at }])
  return out
}

// A write that failed sends no echo: its entry goes (the first that matches).
function discardEcho(echoes, path, value) {
  var pending = echoes[path]
  if (!pending) return echoes
  var index = -1
  for (var i = 0; i < pending.length; i++) {
    if (Model.sameValue(pending[i].value, value)) { index = i; break }
  }
  if (index < 0) return echoes
  var out = Object.assign({}, echoes)
  var rest = pending.slice(0, index).concat(pending.slice(index + 1))
  if (rest.length === 0) delete out[path]
  else out[path] = rest
  return out
}

function writeSent(slice, event) {
  var next = trackEcho(event)
    ? Object.assign({}, slice, { echoes: addEcho(slice.echoes, event.path, event.value, event.at) })
    : slice
  var v = event.value || {}
  if (event.path === Model.paths.mute && typeof v.bool_ === "boolean") next = set(next, { muted: v.bool_ })
  return next
}

function writeDone(slice, event) {
  if (event.ok) {
    var patch = { lastError: "" }
    if (startsCooldown(event)) patch.switchingSource = true
    return set(slice, patch)
  }
  var next = trackEcho(event) ? set(slice, { echoes: discardEcho(slice.echoes, event.path, event.value) }) : slice
  var failed = { lastError: "Write to " + event.path + " failed" + (event.status ? " (HTTP " + event.status + ")" : "") }
  var v = event.value || {}
  if (event.path === Model.paths.mute && typeof v.bool_ === "boolean") failed.muted = !v.bool_
  return set(next, failed)
}

// Echoes of our own writes: echoes[path] is a list of { value, at }. A value
// from the speaker that is the same as an entry younger than ECHO_TTL_MS is
// an echo: it is dropped, and the entry is used up. Older entries go.
// Returns { echo, echoes }.
function consumeEcho(echoes, path, value, at) {
  var pending = echoes[path]
  if (!pending) return { echo: false, echoes: echoes }
  pending = pending.filter(function (e) { return at - e.at <= ECHO_TTL_MS })
  var index = -1
  for (var i = 0; i < pending.length; i++) {
    if (Model.sameValue(pending[i].value, value)) { index = i; break }
  }
  if (index >= 0) pending.splice(index, 1)
  var out = Object.assign({}, echoes)
  if (pending.length === 0) delete out[path]
  else out[path] = pending
  return { echo: index >= 0, echoes: out }
}

// Today's Service.qml apply(): one value from the speaker.
function applyValue(slice, path, value, at) {
  var c = consumeEcho(slice.echoes, path, value, at)
  if (c.echoes !== slice.echoes) slice = Object.assign({}, slice, { echoes: c.echoes })
  if (c.echo) return slice
  var v = value || {}
  switch (path) {
  case Model.paths.volume:
    return typeof v.i32_ === "number" ? set(slice, { volume: Math.round(v.i32_) }) : slice
  case Model.paths.mute:
    return typeof v.bool_ === "boolean" ? set(slice, { muted: v.bool_ }) : slice
  case Model.paths.maximumVolume:
    return typeof v.i32_ === "number" && v.i32_ > 0 ? set(slice, { maxVolume: Math.round(v.i32_) }) : slice
  case Model.paths.physicalSource:
    return typeof v.kefPhysicalSource === "string" ? set(slice, { source: v.kefPhysicalSource.slice(0, 40) }) : slice
  case Model.paths.speakerStatus:
    return set(slice, { status: typeof v.kefSpeakerStatus === "string" ? v.kefSpeakerStatus.slice(0, 40) : "" })
  case Model.paths.deviceName:
    return typeof v.string_ === "string" ? set(slice, { deviceName: v.string_.slice(0, 80) }) : slice
  case Model.paths.playerData:
    return Object.assign({}, slice, { nowPlaying: Model.parseNowPlaying(v), loadedNowPlaying: true })
  case Model.paths.playTime:
    return typeof v.i64_ === "number" ? Object.assign({}, slice, { playTime: { ms: v.i64_, at: at } }) : slice
  case Model.paths.networkInfo:
    return set(slice, { medium: Model.networkMedium(v) })
  }
  return slice
}

// A new connection (or none): today's Service.qml restart().
function restart(slice, generation, connection) {
  return Object.assign({}, slice, {
    generation: generation, connection: connection, detail: "", queueId: "", backoff: 1,
    loadedNowPlaying: false, lastError: ""
  })
}

function reduce(slice, event, state) {
  switch (event.type) {
  case E.SPEAKER_CONNECTING:
    return restart(slice, event.generation, "connecting")
  case E.SPEAKER_IDLE:
    return restart(slice, event.generation, "idle")
  case E.UI_VOLUME_SET:
    if (slice.connection !== "connected") return slice
    var volume = volumeFor(event, { speaker: slice, settings: state.settings })
    return volume === null ? slice : set(slice, { volume: volume })
  case E.SPEAKER_SOURCE_COOLDOWN_ENDED:
    return set(slice, { switchingSource: false })
  // The mute went to Roon or Music Assistant (effects/transport.js): shown
  // at once, the old one again when it fails.
  case E.SENDER_MUTE_SENT:
    return set(slice, { muted: !!event.muted })
  case E.SENDER_MUTE_FAILED:
    return set(slice, { muted: !event.muted })
  }
  // The rest are replies: only those of the current connection count.
  if (event.generation !== slice.generation) return slice
  switch (event.type) {
  case E.SPEAKER_SUBSCRIBED:
    return set(slice, { queueId: event.queueId, connection: "connected", detail: "", backoff: 1 })
  case E.SPEAKER_LOST:
    return set(slice, {
      queueId: "", connection: "reconnecting", detail: String(event.reason || ""),
      backoff: Math.min(slice.backoff * 2, MAX_BACKOFF_S)
    })
  case E.SPEAKER_POLLED:
    return (event.items || []).reduce(function (s, item) {
      return applyValue(s, item.path, item.value, event.at)
    }, slice)
  case E.SPEAKER_READ:
    return applyValue(slice, event.path, event.value, event.at)
  case E.SPEAKER_WRITE_SENT:
    return writeSent(slice, event)
  case E.SPEAKER_WRITE_DONE:
    return writeDone(slice, event)
  case E.SPEAKER_VOLUME_REVERTED:
    // As today's revertVolume: set at once; pending echoes are not checked.
    var v = event.value || {}
    return typeof v.i32_ === "number" ? set(slice, { volume: Math.round(v.i32_) }) : slice
  }
  return slice
}

module.exports = {
  key: "speaker", initial: initial, reduce: reduce,
  ECHO_TTL_MS: ECHO_TTL_MS, MAX_BACKOFF_S: MAX_BACKOFF_S,
  clampVolume: clampVolume, volumeFor: volumeFor, startsCooldown: startsCooldown
}
