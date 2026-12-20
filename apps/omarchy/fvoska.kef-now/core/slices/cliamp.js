// The cliamp slice: the best cliamp MPRIS player, as QML last saw it
// (cliamp/changed), and the radio station the effect looked up.
// A snapshot with present:false resets the slice (the station too).
var E = require("../events.js").E

function initial() {
  return {
    present: false, bus: "", state: "", title: "", artist: "", album: "", artUrl: "", lengthMs: 0,
    canPrevious: false, canNext: false, canToggle: false, canSeek: false, positionSupported: false,
    station: ""
  }
}

function text(v, max) { return typeof v === "string" ? v.slice(0, max) : "" }
function ms(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n) : 0 }

// The snapshot as stored. The station is not part of it: it stays while the
// player stays, and the effect sets it.
function fromSnapshot(snap, station) {
  return {
    present: true, bus: text(snap.bus, 200), state: text(snap.state, 20),
    title: text(snap.title, 300), artist: text(snap.artist, 300), album: text(snap.album, 300),
    artUrl: text(snap.artUrl, 2000), lengthMs: ms(snap.lengthMs),
    canPrevious: !!snap.canPrevious, canNext: !!snap.canNext, canToggle: !!snap.canToggle,
    canSeek: !!snap.canSeek, positionSupported: !!snap.positionSupported,
    station: station
  }
}

function same(a, b) {
  for (var k in a) if (a[k] !== b[k]) return false
  return true
}

function reduce(slice, event) {
  if (event.type === E.CLIAMP_CHANGED) {
    var snap = event.snapshot
    if (!snap || !snap.present) return same(slice, initial()) ? slice : initial()
    var next = fromSnapshot(snap, slice.station)
    return same(slice, next) ? slice : next
  }
  if (event.type === E.CLIAMP_STATION) {
    var name = text(event.name, 120)
    return name === slice.station ? slice : Object.assign({}, slice, { station: name })
  }
  return slice
}

module.exports = { key: "cliamp", initial: initial, reduce: reduce }
