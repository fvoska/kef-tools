// Derived facts: pure functions of the state. QML reads them (later through
// the views) and never computes these rules itself.
var Model = require("../Model.js")

function connected(state) { return state.speaker.connection === "connected" }
function standby(state) { return state.speaker.status === "standby" }
function acceptsVolumeWrites(state) { return connected(state) && !standby(state) }
function isPhysicalInput(state) { return Model.isPhysicalInput(state.speaker.nowPlaying) }
function playing(state) { return !!state.speaker.nowPlaying && state.speaker.nowPlaying.state === "playing" }

module.exports = {
  connected: connected, standby: standby, acceptsVolumeWrites: acceptsVolumeWrites,
  isPhysicalInput: isPhysicalInput, playing: playing
}
