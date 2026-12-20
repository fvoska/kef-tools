// Derived facts: pure functions of the state. QML reads them (later through
// the views) and never computes these rules itself.
var Model = require("../Model.js")

function connected(state) { return state.speaker.connection === "connected" }
function standby(state) { return state.speaker.status === "standby" }
function acceptsVolumeWrites(state) { return connected(state) && !standby(state) }
function isPhysicalInput(state) { return Model.isPhysicalInput(state.speaker.nowPlaying) }
function playing(state) { return !!state.speaker.nowPlaying && state.speaker.nowPlaying.state === "playing" }

// Whose track the card shows: "cliamp" or "kef" (see Model.resolvePlayback).
function origin(state) {
  var c = state.cliamp
  return Model.resolvePlayback(state.settings.cliamp, standby(state), state.speaker.source, state.speaker.nowPlaying,
    { present: c.present, state: c.state, title: c.title })
}
function fromCliamp(state) { return origin(state) === "cliamp" && state.cliamp.present }

// A volume limit of -1 is "no limit".
function limitOrNull(v) { return v >= 0 ? v : null }
function limitRange(state) {
  return Model.limitRange(state.speaker.maxVolume, limitOrNull(state.settings.limitMin), limitOrNull(state.settings.limitMax))
}
function limitsActive(state) { return state.settings.limitMin >= 0 || state.settings.limitMax >= 0 }
function availableSources(state) { return Model.availableSources(state.speaker.source) }
function ledColor(state) {
  return Model.ledColor(state.speaker.source, standby(state), state.speaker.nowPlaying.serviceID)
}

// The sender ("" until the sender selector exists) holds the mute over AirPlay.
function muteHeldBySource(state) {
  return Model.muteHeldBySource(state.speaker.muted, state.speaker.nowPlaying, "")
}

// Where ui/muteToggle goes: "none" (the source holds the mute) or "speaker".
// A sender that takes the mute (Roon, Music Assistant) gets its own value
// here, and the speaker's mute path then does nothing.
function muteRoute(state) {
  if (muteHeldBySource(state)) return "none"
  return "speaker"
}

// Omarchy's OSD, with the speaker's level (today's Service.qml showOsd).
function osdPayload(state) {
  var s = state.speaker
  return s.muted
    ? { icon: "volume-muted", message: s.deviceName || "KEF", duration: "1200" }
    : { icon: "", value: String(s.volume), max: String(Math.max(1, s.maxVolume)), progressText: String(s.volume), duration: "1200" }
}

// Music Assistant is set up: a URL and a token.
function massConfigured(state) { return state.settings.mass.url !== "" && state.mass.token !== "" }

// While the speaker plays a stream a sender could feed (AirPlay without
// controls of its own), Music Assistant is asked what it plays: it has no
// push channel the shell can open. Roon's zones arrive by themselves.
function massWatch(state) {
  var np = state.speaker.nowPlaying
  return massConfigured(state) && state.mass.status === "ok" && (np.state === "playing" || np.state === "paused")
    && Model.senderTakesTransport(state.speaker.source, np, "playing")
}

function roonReady(state) { return state.roon.status === "connected" }
// The speaker's Roon zone: the one chosen in Settings, else the one named
// like the speaker. null while Roon is not connected.
function roonZone(state) {
  return roonReady(state) ? Model.roonPickZone(state.roon.zones, state.speaker.deviceName, state.settings.roon.zone) : null
}

module.exports = {
  connected: connected, standby: standby, acceptsVolumeWrites: acceptsVolumeWrites,
  origin: origin, fromCliamp: fromCliamp,
  isPhysicalInput: isPhysicalInput, playing: playing,
  limitRange: limitRange, limitsActive: limitsActive, availableSources: availableSources, ledColor: ledColor,
  muteHeldBySource: muteHeldBySource, muteRoute: muteRoute, osdPayload: osdPayload,
  massConfigured: massConfigured, massWatch: massWatch, roonReady: roonReady, roonZone: roonZone
}
