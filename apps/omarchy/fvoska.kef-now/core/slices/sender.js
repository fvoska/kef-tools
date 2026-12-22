// The sender slice: the sender (selectors.sender) as it was while the
// speaker last played. It stays through a pause or stop: once paused, Music
// Assistant's AirPlay player reports idle.
var E = require("../events.js").E

function initial() { return { held: "" } }

function reduce(slice, event) {
  if (event.type !== E.SENDER_HELD) return slice
  var held = event.sender === "roon" || event.sender === "mass" ? event.sender : ""
  return held === slice.held ? slice : { held: held }
}

module.exports = { key: "sender", initial: initial, reduce: reduce }
