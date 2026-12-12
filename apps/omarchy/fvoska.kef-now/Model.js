// Pure logic for the KEF Now plugin: the speaker's value envelopes, the
// now-playing parser, input names and LED colours, transport rules and the
// volume step. Ported from apps/macos/Sources/KefKit so both apps behave the
// same; no QML in here, so tests/model.test.js runs it under node.

var paths = {
  volume: "player:volume",
  mute: "settings:/mediaPlayer/mute",
  maximumVolume: "settings:/kef/host/maximumVolume",
  physicalSource: "settings:/kef/play/physicalSource",
  speakerStatus: "settings:/kef/host/speakerStatus",
  deviceName: "settings:/deviceName",
  modelName: "settings:/kef/host/modelName",
  playerData: "player:player/data",
  playTime: "player:player/data/playTime",
  playerControl: "player:player/control",
  networkInfo: "network:info"
}

// The paths the event queue subscribes to, and that a reconnect re-reads.
var subscribedPaths = [
  paths.volume, paths.mute, paths.physicalSource, paths.speakerStatus,
  paths.maximumVolume, paths.deviceName, paths.playerData, paths.playTime,
  paths.networkInfo
]

// The five inputs the LSX II LT reports, in the order the panel shows them.
var selectableSources = ["wifi", "bluetooth", "tv", "optical", "usb"]

var stepRange = { min: 1, max: 10 }
var defaultStep = 2

// ---------------------------------------------------------------- envelopes

function i32(value) { return { type: "i32_", i32_: Math.round(value) } }
function boolEnvelope(value) { return { type: "bool_", bool_: !!value } }
function control(command) { return { control: String(command) } }
function sourceEnvelope(raw) { return { type: "kefPhysicalSource", kefPhysicalSource: String(raw) } }
function statusEnvelope(raw) { return { type: "kefSpeakerStatus", kefSpeakerStatus: String(raw) } }

function isObject(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }

// getData answers with a one-element array; events carry the bare value.
function unwrap(json) {
  return Array.isArray(json) ? (json.length > 0 ? json[0] : null) : json
}

function str(v, maxLength) {
  if (typeof v !== "string") return ""
  return v.length > (maxLength || 300) ? v.slice(0, maxLength || 300) : v
}

function int(v) {
  return typeof v === "number" && isFinite(v) && Math.round(v) === v ? v : null
}

function at(obj, keys) {
  var cur = obj
  for (var i = 0; i < keys.length; i++) {
    if (!isObject(cur)) return undefined
    cur = cur[keys[i]]
  }
  return cur
}

// Deep equality for echo matching; values are small JSON envelopes.
function sameValue(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical)
  if (!isObject(v)) return v
  var out = {}
  Object.keys(v).sort().forEach(function(k) { out[k] = canonical(v[k]) })
  return out
}

// ---------------------------------------------------------------- sources

function sourceKind(raw) {
  switch (String(raw || "")) {
  case "wifi": return "network"
  case "bluetooth": return "bluetooth"
  case "tv": return "tv"
  // pykefcontrol lists `optic`; the LSX II LT sends `optical`.
  case "optic": case "optical": return "optical"
  case "coaxial": return "coaxial"
  case "analog": case "aux": return "aux"
  case "usb": return "usb"
  case "standby": return "standby"
  default: return "unknown"
  }
}

function isSelectableSource(raw) {
  var kind = sourceKind(raw)
  return kind !== "standby" && kind !== "unknown"
}

// The verified list, plus the active input when the speaker reports one the
// list does not know (coaxial or aux on other models).
function availableSources(current) {
  var list = selectableSources.slice()
  if (isSelectableSource(current) && list.indexOf(current) === -1) list.push(current)
  return list
}

// English names; the panel translates by kind through its catalog.
function sourceName(raw, medium) {
  switch (sourceKind(raw)) {
  case "network": return mediumName(medium)
  case "bluetooth": return "Bluetooth"
  case "tv": return "HDMI"
  case "optical": return "Optical"
  case "coaxial": return "Coaxial"
  case "aux": return "Aux"
  case "usb": return "USB"
  case "standby": return "Standby"
  default: return str(raw, 40)
  }
}

function mediumName(medium) {
  if (medium === "ethernet") return "Ethernet"
  if (medium === "wifi") return "Wi-Fi"
  return "Network"
}

// Nerd Font (md-) glyph per input.
function sourceGlyph(raw, medium) {
  switch (sourceKind(raw)) {
  case "network": return networkGlyph(medium)
  case "bluetooth": return "\u{F00AF}" // md-bluetooth
  case "tv": return "\u{F0502}"        // md-television
  case "optical": return "\u{F12B8}"   // md-toslink
  case "coaxial": return "\u{F186B}"   // md-audio_input_rca
  case "aux": return "\u{F186C}"       // md-audio_input_stereo_minijack
  case "usb": return "\u{F0553}"       // md-usb
  default: return "\u{F04C3}"          // md-speaker
  }
}

function networkGlyph(medium) {
  if (medium === "wifi") return "\u{F05A9}"     // md-wifi
  if (medium === "ethernet") return "\u{F0200}" // md-ethernet
  return "\u{F0318}"                             // md-lan_connect
}

// LED colour of the active input, from the LSX II manual §17.4.
var ledColors = {
  white: "#f2f2f2",
  green: "#3fbf5f",
  blue: "#3b7bff",
  lightBlue: "#6fd3ff",
  purple: "#a66bff",
  pink: "#ff6fb5",
  yellow: "#ffd23f",
  amber: "#ffa53f"
}

function ledColor(raw, standby, serviceID) {
  if (standby) return ledColors.amber
  if (serviceID === "spotify") return ledColors.green
  switch (sourceKind(raw)) {
  case "network": return ledColors.white
  case "bluetooth": return ledColors.blue
  case "tv": return ledColors.lightBlue
  case "optical": return ledColors.purple
  case "usb": case "coaxial": return ledColors.pink
  case "aux": return ledColors.yellow
  default: return ""
  }
}

// `network:info`: wired up wins; both up at once has not been observed.
function networkMedium(value) {
  var info = at(unwrap(value), ["networkInfo"])
  if (at(info, ["wired", "state"]) === "up") return "ethernet"
  if (at(info, ["wireless", "state"]) === "up") return "wifi"
  return "unknown"
}

// ---------------------------------------------------------------- now playing

function emptyNowPlaying() {
  return {
    state: "", title: "", artist: "", album: "", coverUrl: "", durationMs: 0,
    serviceName: "", serviceNameOverride: "", serviceID: "", playLogicPath: "",
    controls: null
  }
}

function parseNowPlaying(json) {
  var obj = unwrap(json)
  var np = emptyNowPlaying()
  if (!isObject(obj)) return np
  var track = at(obj, ["trackRoles"])
  var trackMeta = at(track, ["mediaData", "metaData"])
  var mediaMeta = at(obj, ["mediaRoles", "mediaData", "metaData"])
  var controls = at(obj, ["controls"])

  np.state = str(obj.state, 20)
  np.title = str(at(track, ["title"]))
  np.artist = str(at(trackMeta, ["artist"]))
  np.album = str(at(trackMeta, ["album"]))
  var icon = str(at(track, ["icon"]), 2000)
  // Only web images: a cover is fetched by the shell, so nothing else is let through.
  np.coverUrl = /^https?:\/\//i.test(icon) ? icon : ""
  np.durationMs = Math.max(0, int(at(obj, ["status", "duration"])) || 0)
  np.serviceName = str(at(obj, ["mediaRoles", "title"]))
  np.serviceNameOverride = str(at(trackMeta, ["serviceNameOverride"]))
  np.serviceID = str(at(mediaMeta, ["serviceID"]), 40)
  np.playLogicPath = str(at(trackMeta, ["playLogicPath"]), 100) || str(at(mediaMeta, ["playLogicPath"]), 100)
  if (isObject(controls)) {
    np.controls = {
      pause: controls.pause === true,
      next: controls.next_ === true,
      previous: controls.previous === true
    }
  }
  return np
}

// A wired or Bluetooth input of the speaker itself: no metadata, no transport.
function isPhysicalInput(np) { return !!np && np.playLogicPath === "kef:/playlogic" }

// title → serviceNameOverride → serviceName → the input name while it plays.
// Returns { key, arg } for the panel to translate when it is not a real title.
function headline(np, source, medium) {
  if (isPhysicalInput(np)) return { key: "headline.input", arg: sourceName(source, medium) }
  var known = np.title || np.serviceNameOverride || np.serviceName
  if (known) return { key: "", arg: known }
  if (np.state === "playing") return { key: "", arg: sourceName(source, medium) }
  return { key: "headline.nothing", arg: "" }
}

// Which transport buttons work. Over AirPlay only pause works, and once
// paused the stream has to be resumed at its source.
function transport(np) {
  if (!np) return { previous: false, next: false, playPause: false, hint: "" }
  if (np.controls) {
    return { previous: np.controls.previous, next: np.controls.next, playPause: np.controls.pause, hint: "" }
  }
  if (np.serviceID === "airplay") {
    var playing = np.state === "playing"
    return { previous: false, next: false, playPause: playing, hint: playing ? "" : "transport.airplayPaused" }
  }
  return { previous: false, next: false, playPause: false, hint: "" }
}

// AirPlay rejects `pause` ("Control is not supported"); its pause ends the
// stream, which is `stop`.
function playPauseCommand(np) {
  return np && np.controls ? "pause" : "stop"
}

// While an AirPlay sender plays, it owns the mute and re-asserts it.
function muteHeldBySource(muted, np) {
  return !!muted && !!np && np.serviceID === "airplay" && !np.controls && np.state === "playing"
}

function formatTime(ms) {
  var seconds = Math.floor(Math.max(ms || 0, 0) / 1000)
  var s = seconds % 60
  return Math.floor(seconds / 60) + ":" + (s < 10 ? "0" : "") + s
}

// ---------------------------------------------------------------- cliamp

// cliamp (a terminal music player) publishes MPRIS as this bus name; a second
// instance would add a suffix.
var cliampBusName = "org.mpris.MediaPlayer2.cliamp"

function isCliampBusName(name) {
  var n = String(name || "")
  return n === cliampBusName || n.indexOf(cliampBusName + ".") === 0
}

// Inputs the PC can reach the speaker through. Network inputs (AirPlay, Cast,
// Spotify Connect) carry their own metadata, so cliamp never covers them.
function isWiredInput(source, np) {
  if (np && isPhysicalInput(np)) return true
  var kind = sourceKind(source)
  return kind === "usb" || kind === "optical" || kind === "tv" || kind === "coaxial" || kind === "aux" || kind === "bluetooth"
}

// Whose track the card shows: "cliamp" while it plays or is paused and the
// speaker sits on an input the PC can feed, otherwise the speaker's own.
// A paused cliamp still wins, so it can be resumed from the card.
// cliamp: { present, state ("playing" | "paused" | "stopped"), title }
function resolvePlayback(enabled, standby, source, np, cliamp) {
  if (!enabled || standby || !cliamp || !cliamp.present) return "kef"
  if (cliamp.state !== "playing" && cliamp.state !== "paused") return "kef"
  if (!cliamp.title) return "kef"
  return isWiredInput(source, np) ? "cliamp" : "kef"
}

// Who the keyboard's media keys belong to. The speaker takes them while cliamp
// feeds it, or while it plays a network source (AirPlay, Cast, Spotify
// Connect...) or reports transport controls of its own. On a wired input the
// music comes from a desktop player, so the keys go on to Omarchy's media
// service. Returns "cliamp", "kef" or "" (not ours).
function mediaKeyOwner(connected, standby, source, np, fromCliamp) {
  if (fromCliamp) return "cliamp"
  if (!connected || standby || isPhysicalInput(np)) return ""
  if (np && np.controls) return "kef"
  return sourceKind(source) === "network" ? "kef" : ""
}

// A cover the shell may load for a local player: web images and local files.
function safeArtUrl(url) {
  var u = str(url, 2000)
  return /^(https?|file):\/\//i.test(u) ? u : ""
}

// `cliamp status --json`: the radio station's name, when it plays one.
function cliampStation(text) {
  var s = null
  try { s = JSON.parse(String(text || "")) } catch (e) { return "" }
  var track = isObject(s) ? s.track : null
  return isObject(track) ? str(track.station, 120) : ""
}

// ---------------------------------------------------------------- volume

function clampStep(step) {
  var n = parseInt(step, 10)
  if (isNaN(n)) return defaultStep
  return Math.min(Math.max(n, stepRange.min), stepRange.max)
}

// One press of a volume key as a new absolute volume. The speaker can already
// sit outside the limits (the remote ignores them), so a press only ever
// moves the way it asks.
function stepVolume(current, direction, step, hardMax, limitMin, limitMax) {
  var size = clampStep(step)
  var target = current + (direction === "up" ? size : -size)
  var clamped = clampToLimits(target, hardMax, limitMin, limitMax)
  return direction === "up" ? Math.max(clamped, current) : Math.min(clamped, current)
}

function limitRange(hardMax, limitMin, limitMax) {
  var max = Math.max(1, hardMax || 100)
  var lower = Math.max(0, Math.min(isFinite(limitMin) && limitMin !== null ? limitMin : 0, max))
  var upper = Math.max(lower, Math.min(isFinite(limitMax) && limitMax !== null ? limitMax : max, max))
  return { min: lower, max: upper }
}

function clampToLimits(value, hardMax, limitMin, limitMax) {
  var r = limitRange(hardMax, limitMin, limitMax)
  return Math.min(Math.max(Math.round(value), r.min), r.max)
}

// ---------------------------------------------------------------- discovery

// `avahi-browse -tpr _airplay._tcp` lines: resolved entries start with `=`,
// fields are `;`-separated, and the TXT record is the last field.
function parseAvahi(text) {
  var found = []
  var seen = {}
  String(text || "").split("\n").forEach(function(line) {
    var f = line.split(";")
    if (f[0] !== "=" || f[2] !== "IPv4" || f.length < 10) return
    var txt = f.slice(9).join(";")
    if (!/"manufacturer=KEF"/i.test(txt)) return
    var host = f[7]
    if (!isIPv4(host) || seen[host]) return
    seen[host] = true
    var model = (txt.match(/"model=([^"]*)"/) || [])[1] || "KEF"
    found.push({ host: host, name: decodeAvahi(f[3]).slice(0, 80), model: model.slice(0, 40) })
  })
  return found
}

// ------------------------------------------------------------ Music Assistant
//
// The speaker can only `stop` an AirPlay stream, which the sender never hears
// about. Music Assistant (and Roon) can pause it where it starts.

// `avahi-browse -tpr _mass._tcp` → [{ url, name }]: Music Assistant servers.
function parseMassAvahi(text) {
  var found = []
  var seen = {}
  String(text || "").split("\n").forEach(function(line) {
    var f = line.split(";")
    if (f[0] !== "=" || f[2] !== "IPv4" || f.length < 10) return
    var txt = f.slice(9).join(";")
    var url = ((txt.match(/"base_url=([^"]*)"/) || [])[1] || "").replace(/\/+$/, "")
    if (!url) url = "http://" + f[7] + ":" + f[8]
    if (!isMassUrl(url) || seen[url]) return
    seen[url] = true
    var name = ((txt.match(/"name=([^"]*)"/) || [])[1] || "Music Assistant").slice(0, 80)
    found.push({ url: url, name: name })
  })
  return found
}

// http(s)://host[:port], nothing else: no path, credentials or query.
function isMassUrl(u) {
  var m = String(u || "").match(/^https?:\/\/([A-Za-z0-9.-]{1,253})(:(\d{1,5}))?$/)
  if (!m) return false
  return !m[3] || (parseInt(m[3], 10) > 0 && parseInt(m[3], 10) < 65536)
}

function massPlayerIp(p) {
  var info = (p && p.device_info) || {}
  var ids = info.identifiers || {}
  return String(ids.ip_address || info.ip_address || "")
}

// The Music Assistant player that is the speaker at `host`: matched by IP
// address. Several can match (one per protocol, plus MA's merged player); a
// playing one wins, then a paused one, then the merged (non-protocol) player.
function massMatchPlayer(players, host) {
  if (!Array.isArray(players) || !host) return null
  var best = null
  var bestRank = -1
  players.forEach(function(p) {
    if (!p || typeof p.player_id !== "string" || p.available === false || p.enabled === false) return
    if (massPlayerIp(p) !== host) return
    var state = String(p.playback_state || p.state || "")
    var rank = (state === "playing" ? 4 : state === "paused" ? 2 : 0) + (p.type === "protocol" ? 0 : 1)
    if (rank > bestRank) { best = p; bestRank = rank }
  })
  if (!best) return null
  return {
    id: best.player_id.slice(0, 200),
    name: String(best.display_name || best.name || best.player_id).slice(0, 80),
    state: String(best.playback_state || best.state || "idle").slice(0, 20)
  }
}

// A Home Assistant long-lived token pasted by mistake: a JWT whose claims are
// only iss/iat/exp. Music Assistant's own tokens also carry sub, jti, username...
function isHomeAssistantToken(token) {
  var parts = String(token || "").trim().split(".")
  if (parts.length !== 3) return false
  var claims = null
  try {
    var b = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    while (b.length % 4) b += "="
    claims = JSON.parse(typeof Qt !== "undefined" ? Qt.atob(b) : Buffer.from(b, "base64").toString("utf8"))
  } catch (e) { return false }
  if (!claims || typeof claims !== "object") return false
  var keys = Object.keys(claims).sort().join(",")
  return keys === "exp,iat,iss"
}

function massPlayerSummary(p) {
  return {
    id: p.player_id.slice(0, 200),
    name: String(p.display_name || p.name || p.player_id).slice(0, 80),
    state: String(p.playback_state || p.state || "idle").slice(0, 20)
  }
}

// The players to offer in Settings: Music Assistant's own players (not the
// per-protocol ones it merges into them), available and not hidden, the one
// at the speaker's address first, then by name. Capped at 100.
function massPlayerOptions(players, host) {
  if (!Array.isArray(players)) return []
  var list = []
  players.forEach(function(p) {
    if (!p || typeof p.player_id !== "string" || p.available === false || p.enabled === false || p.hide_in_ui) return
    if (p.type === "protocol") return
    var o = massPlayerSummary(p)
    o.matches = !!host && massPlayerIp(p) === host
    list.push(o)
  })
  list.sort(function(a, b) { return (b.matches - a.matches) || a.name.localeCompare(b.name) })
  return list.slice(0, 100)
}

// The player transport goes to: the one picked in Settings, else the match by
// IP. A picked player that is gone gives null.
function massPickPlayer(players, host, chosenId) {
  if (!chosenId) return massMatchPlayer(players, host)
  if (!Array.isArray(players)) return null
  for (var i = 0; i < players.length; i++) {
    var p = players[i]
    if (p && p.player_id === chosenId && p.available !== false) return massPlayerSummary(p)
  }
  return null
}

// ------------------------------------------------------------ Roon
//
// Zones come from bin/kef-now-roon ({ id, name, state, ... }). Roon knows no
// device addresses, so the automatic choice is the zone named like the speaker.

// Roon's zone state in sender terms: loading counts as playing.
function roonZoneState(z) {
  var s = z ? String(z.state || "") : ""
  return s === "playing" || s === "loading" ? "playing" : (s === "paused" ? "paused" : "idle")
}

function roonPickZone(zones, deviceName, chosenId) {
  if (!Array.isArray(zones)) return null
  if (chosenId) {
    for (var i = 0; i < zones.length; i++) if (zones[i] && zones[i].id === chosenId) return zones[i]
    return null
  }
  var wanted = String(deviceName || "").trim().toLowerCase()
  if (!wanted) return null
  var best = null
  zones.forEach(function(z) {
    if (!z || String(z.name || "").trim().toLowerCase() !== wanted) return
    if (!best || (roonZoneState(z) === "playing" && roonZoneState(best) !== "playing")) best = z
  })
  return best
}

// Transport command names: the plugin's → Roon's transport:2/control.
function roonControl(command) {
  return { play_pause: "playpause", next: "next", previous: "previous" }[command] || ""
}

// "192.168.1.41" or "core.local:9331"; the helper does the same check.
function isRoonAddress(a) {
  var m = String(a || "").trim().match(/^([A-Za-z0-9.-]{1,253})(:(\d{1,5}))?$/)
  return !!m && (!m[3] || (parseInt(m[3], 10) > 0 && parseInt(m[3], 10) < 65536))
}

// Whether a transport command should go to the sender (Music Assistant or
// Roon) instead of the speaker: the speaker plays a network source without
// controls of its own (AirPlay; Cast reports controls and passes them on), and
// the sender's player for this speaker is playing or paused.
function senderTakesTransport(source, np, senderState) {
  if (sourceKind(source) !== "network") return false
  if (np && np.controls) return false
  return senderState === "playing" || senderState === "paused"
}

function decodeAvahi(s) {
  return String(s || "").replace(/\\(\d{3})/g, function(_, d) { return String.fromCharCode(parseInt(d, 10)) })
}

function isIPv4(s) {
  var parts = String(s || "").split(".")
  if (parts.length !== 4) return false
  for (var i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i]) || parseInt(parts[i], 10) > 255) return false
  }
  return true
}

// A host the user typed: an IPv4 address or a plain hostname, nothing that
// could reshape the URL it goes into.
function isValidHost(s) {
  var h = String(s || "").trim()
  if (isIPv4(h)) return true
  return /^[A-Za-z0-9]([A-Za-z0-9-]{0,62})(\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}))*$/.test(h) && h.length <= 253
}

if (typeof module !== "undefined") {
  module.exports = {
    paths: paths, subscribedPaths: subscribedPaths, selectableSources: selectableSources,
    stepRange: stepRange, defaultStep: defaultStep, ledColors: ledColors,
    i32: i32, boolEnvelope: boolEnvelope, control: control, sourceEnvelope: sourceEnvelope,
    statusEnvelope: statusEnvelope, unwrap: unwrap, sameValue: sameValue,
    sourceKind: sourceKind, isSelectableSource: isSelectableSource, availableSources: availableSources,
    sourceName: sourceName, mediumName: mediumName, sourceGlyph: sourceGlyph, networkGlyph: networkGlyph,
    ledColor: ledColor, networkMedium: networkMedium,
    emptyNowPlaying: emptyNowPlaying, parseNowPlaying: parseNowPlaying, isPhysicalInput: isPhysicalInput,
    headline: headline, transport: transport, playPauseCommand: playPauseCommand,
    muteHeldBySource: muteHeldBySource, formatTime: formatTime,
    clampStep: clampStep, stepVolume: stepVolume, limitRange: limitRange, clampToLimits: clampToLimits,
    mediaKeyOwner: mediaKeyOwner,
    parseMassAvahi: parseMassAvahi, isMassUrl: isMassUrl, massMatchPlayer: massMatchPlayer,
    senderTakesTransport: senderTakesTransport, isHomeAssistantToken: isHomeAssistantToken,
    massPlayerOptions: massPlayerOptions, massPickPlayer: massPickPlayer,
    roonZoneState: roonZoneState, roonPickZone: roonPickZone, roonControl: roonControl, isRoonAddress: isRoonAddress,
    parseAvahi: parseAvahi, isIPv4: isIPv4, isValidHost: isValidHost,
    cliampBusName: cliampBusName, isCliampBusName: isCliampBusName, isWiredInput: isWiredInput,
    resolvePlayback: resolvePlayback, safeArtUrl: safeArtUrl, cliampStation: cliampStation
  }
}
