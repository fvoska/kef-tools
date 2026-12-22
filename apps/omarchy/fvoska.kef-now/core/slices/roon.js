// The Roon slice: bin/kef-now-roon's state as its JSON lines tell it (today's
// Service.qml roonStatus / roonDetail / roonCoreName / roonZones /
// roonPositionSec / roonPositionAt). effects/roon.js starts and stops the
// helper.
//
// status: off | starting | searching | connecting | awaiting | connected |
// disconnected | failed.
// The position of the speaker's zone is kept apart from the zones: seek
// lines come every second while it plays and do not rebuild the zone list.
// It is taken from the zone each time the zones or the zone change; with no
// zone it is { sec: 0, at: 0 }.
var Model = require("../../Model.js")
var E = require("../events.js").E

var MAX_ZONES = 100

function initial() {
  return { status: "off", detail: "", core: "", zones: [], position: { sec: 0, at: 0 } }
}

function set(slice, patch) {
  for (var k in patch) {
    if (patch[k] !== slice[k]) return Object.assign({}, slice, patch)
  }
  return slice
}

// No zones, keeping the old (empty) list so an unchanged slice stays the same object.
function noZones(slice) { return slice.zones.length === 0 ? slice.zones : [] }

function text(v, max) { return String(v || "").slice(0, max) }

// The speaker's zone in `slice` (selectors.roonZone, on this slice).
function zoneOf(slice, state) {
  if (slice.status !== "connected") return null
  var deviceName = state && state.speaker ? state.speaker.deviceName : ""
  var chosen = state && state.settings ? state.settings.roon.zone : ""
  return Model.roonPickZone(slice.zones, deviceName, chosen)
}

// Today's roonTakePosition.
function takePosition(slice, state, at) {
  var zone = zoneOf(slice, state)
  var position = zone
    ? { sec: typeof zone.position === "number" ? zone.position : 0, at: at || 0 }
    : { sec: 0, at: 0 }
  if (position.sec === slice.position.sec && position.at === slice.position.at) return slice
  return Object.assign({}, slice, { position: position })
}

// Today's roonEvent, for the lines that change the state.
function line(slice, e, at, state) {
  if (!e || typeof e.event !== "string") return slice
  switch (e.event) {
  case "searching":
    return set(slice, { status: "searching" })
  case "connecting":
    return set(slice, { status: "connecting", detail: text(e.host, 120) })
  case "awaitingApproval":
    return set(slice, { status: "awaiting", core: text(e.core, 120) })
  case "registered":
    return takePosition(set(slice, { status: "connected", core: text(e.core && e.core.name, 120) }), state, at)
  case "zones":
    var zones = Array.isArray(e.zones) ? e.zones.slice(0, MAX_ZONES) : []
    return takePosition(Object.assign({}, slice, { zones: zones }), state, at)
  case "seek":
    var zone = zoneOf(slice, state)
    if (!zone || e.zone !== zone.id || typeof e.seconds !== "number") return slice
    return Object.assign({}, slice, { position: { sec: e.seconds, at: at || 0 } })
  case "disconnected":
    return takePosition(set(slice, { status: "disconnected", detail: text(e.reason, 300), zones: noZones(slice) }), state, at)
  }
  return slice
}

// Roon is wanted while it is on and the settings are read.
function wanted(state) { return !!state && state.settings.loaded && state.settings.roon.enabled }

function reduce(slice, event, state) {
  switch (event.type) {
  case E.ROON_STARTING:
    return set(slice, { status: "starting" })
  case E.ROON_STOPPED:
    return takePosition(set(slice, { status: "off", zones: noZones(slice), core: "" }), state, 0)
  case E.ROON_EXITED:
    var after = wanted(state)
      ? { status: "failed", detail: "helper exited (" + event.code + ")", zones: noZones(slice) }
      : { status: "off", zones: noZones(slice) }
    return takePosition(set(slice, after), state, 0)
  case E.ROON_LINE:
    return line(slice, event.event, event.at, state)
  case E.ROON_ZONE_PICKED:
    return takePosition(slice, state, event.at)
  case E.ROON_POSITION_SET:
    if (typeof event.sec !== "number" || !isFinite(event.sec)) return slice
    return Object.assign({}, slice, { position: { sec: event.sec, at: event.at || 0 } })
  }
  return slice
}

module.exports = { key: "roon", initial: initial, reduce: reduce, wanted: wanted, MAX_ZONES: MAX_ZONES }
