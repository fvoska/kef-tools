// The Music Assistant slice: the token (from the keyring) and what the last
// check or poll found (today's Service.qml massStatus / massPlayerName /
// massPlayers / massPlayer). effects/mass.js asks; this keeps the answer.
//
// status: "" (not set up) | checking | ok | noPlayer | chosenGone | auth |
// haToken | unreachable | keyring.
// The token is never shown and never logged.
var Model = require("../../Model.js")
var E = require("../events.js").E

var MAX_TOKEN = 4096

function initial() {
  return { token: "", tokenLoaded: false, status: "", playerName: "", players: [], player: null }
}

function set(slice, patch) {
  for (var k in patch) {
    if (patch[k] !== slice[k]) return Object.assign({}, slice, patch)
  }
  return slice
}

// A failed players/all: 401 and 403 are a bad token (a Home Assistant token
// pasted by mistake has its own status), anything else is unreachable.
function failedStatus(httpStatus, token) {
  if (httpStatus === 401 || httpStatus === 403) return Model.isHomeAssistantToken(token) ? "haToken" : "auth"
  return "unreachable"
}

// mass/found: the player transport goes to, with its active queue (after a
// pause, MA reports the AirPlay player and its queue as idle; the queue's
// state wins), on this machine's clock.
function found(slice, event, state) {
  var settings = (state && state.settings) || { host: "", mass: { player: "" } }
  var p = event.player || null
  var q = event.queue || null
  if (p && q) p = Object.assign({}, p, { queueId: q.id, state: q.state })
  return Object.assign({}, slice, {
    players: Model.massPlayerOptions(event.players, settings.host),
    status: p ? "ok" : (settings.mass.player !== "" ? "chosenGone" : "noPlayer"),
    playerName: p ? p.name : "",
    player: p ? Model.massClock(p, event.at, event.serverMs) : null
  })
}

function reduce(slice, event, state) {
  switch (event.type) {
  case E.MASS_TOKEN_LOADED:
    return set(slice, { token: String(event.token || "").trim().slice(0, MAX_TOKEN), tokenLoaded: true })
  case E.MASS_KEYRING_FAILED:
    return set(slice, { status: "keyring" })
  case E.MASS_CHECKING:
    return set(slice, { status: "checking" })
  case E.MASS_IDLE:
    if (slice.status === "" && slice.playerName === "" && slice.players.length === 0 && slice.player === null) return slice
    return Object.assign({}, slice, { status: "", playerName: "", players: [], player: null })
  case E.MASS_NO_PLAYER:
    return set(slice, { status: "noPlayer" })
  case E.MASS_FOUND:
    return found(slice, event, state)
  case E.MASS_POSITION_SET:
    if (!slice.player || typeof event.ms !== "number" || !isFinite(event.ms)) return slice
    return Object.assign({}, slice, { player: Object.assign({}, slice.player, { elapsedMs: event.ms, elapsedAt: event.at || 0 }) })
  case E.MASS_FAILED:
    return set(slice, { status: failedStatus(event.status, slice.token), playerName: "", player: null })
  }
  return slice
}

module.exports = { key: "mass", initial: initial, reduce: reduce, MAX_TOKEN: MAX_TOKEN }
