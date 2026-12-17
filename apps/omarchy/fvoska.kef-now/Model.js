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

// While an AirPlay sender plays, it owns the mute and re-asserts it. Not when
// that sender is Roon or Music Assistant (`sender`): the mute goes to it.
function muteHeldBySource(muted, np, sender) {
  if (sender) return false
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
  return massPlayerSummary(best)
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
    state: String(p.playback_state || p.state || "idle").slice(0, 20),
    title: massMedia(p).title,
    media: massMedia(p),
    // How far into the track, and when MA stamped that (ms since the epoch, its clock).
    elapsedMs: massElapsed(p).ms,
    elapsedAt: massElapsed(p).at
  }
}

// current_media's elapsed time counts from the track's start; the player's
// own, over AirPlay, from the stream's, which MA restarts on every seek. So
// current_media's wins, the player's only when it has none.
function massElapsed(p) {
  var m = p && isObject(p.current_media) ? p.current_media : {}
  var src = typeof m.elapsed_time === "number" ? m : (p || {})
  return {
    ms: Math.max(0, Math.round((Number(src.elapsed_time) || 0) * 1000)),
    at: Math.max(0, Math.round((Number(src.elapsed_time_last_updated) || 0) * 1000))
  }
}

// MA stamps elapsed time with its own clock, and stamps current_media's only
// when a track starts or after a seek, so the stamp's age says nothing about
// skew. The skew comes from its reply's Date header (`serverMs`, whole
// seconds): over 5 s off this machine's clock, the stamp is moved by it.
function massClock(player, nowMs, serverMs) {
  if (!player || !player.elapsedAt || !isFinite(serverMs)) return player
  var skew = serverMs - nowMs
  if (Math.abs(skew) <= 5000) return player
  return Object.assign({}, player, { elapsedAt: player.elapsedAt - skew })
}

// What an MA player plays or last played, from its current_media.
function massMedia(p) {
  var m = p && isObject(p.current_media) ? p.current_media : {}
  return {
    title: str(m.title, 300), artist: str(m.artist, 300), album: str(m.album, 300),
    imageUrl: str(m.image_url, 2000), durationMs: Math.max(0, Math.round((Number(m.duration) || 0) * 1000))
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

// Which sender gets a transport command when both Roon and Music Assistant
// could have the speaker: "roon", "mass" or "" (neither). Playing beats
// paused, since a paused sender would start over on `next`; between equals,
// `last` (the sender last seen playing) wins, else Roon.
function pickSender(roonState, massState, last) {
  var rank = function(st) { return st === "playing" ? 2 : st === "paused" ? 1 : 0 }
  var r = rank(roonState)
  var m = rank(massState)
  if (!r && !m) return ""
  if (r !== m) return r > m ? "roon" : "mass"
  return last === "mass" ? "mass" : "roon"
}

// Which sender feeds the speaker, for the card and for transport: "roon",
// "mass" or "". `roon`/`mass` are { state, title } or null (not set up),
// `held` the sender this returned while the speaker last played.
// While the speaker plays, a sender counts when it plays too; when both do,
// the one whose title is the speaker's wins (titles only break ties: AirPlay
// metadata can lag the sender's), else pickSender.
// Paused or stopped, the held sender stays: once it pauses, Music Assistant's
// AirPlay player reports idle, and another sender's paused zone says nothing
// about who fed the speaker.
function nowPlayingSender(source, np, roon, mass, held) {
  if (!np || !senderTakesTransport(source, np, "playing")) return ""
  if (np.state !== "playing") return (held === "roon" && roon) || (held === "mass" && mass) ? held : ""
  var title = String(np.title || "").trim().toLowerCase()
  var judge = function(sender) {
    if (!sender || sender.state !== "playing") return { state: "", matched: false }
    var t = String(sender.title || "").trim().toLowerCase()
    return { state: "playing", matched: !!title && t === title }
  }
  var r = judge(roon)
  var m = judge(mass)
  if (r.state && m.state && r.matched !== m.matched) return r.matched ? "roon" : "mass"
  // Just resumed: the speaker plays before a sender's state catches up (MA is
  // polled), its metadata not in yet or a placeholder: keep the held one.
  if (!r.state && !m.state && placeholderMetadata(np)) return (held === "roon" && roon) || (held === "mass" && mass) ? held : ""
  return pickSender(r.state, m.state, held)
}

// The speaker has no real metadata: nothing, or only a title, which over
// AirPlay is then the sending program's name (MA's "cliairplay" on resume).
function placeholderMetadata(np) {
  return !np || !np.title || (!np.artist && !np.album)
}

// What `sender` plays or last played, for the card while the speaker has no
// metadata of its own: { title, artist, album, coverUrl, durationMs } or null.
// Roon gives no picture URL, only an image key.
function senderTrack(sender, roonZone, massPlayer) {
  var t = null
  if (sender === "roon" && roonZone) {
    t = { title: str(roonZone.title, 300), artist: str(roonZone.artist, 300), album: str(roonZone.album, 300),
          coverUrl: "", durationMs: Math.max(0, Math.round(Number(roonZone.length) || 0) * 1000) }
  } else if (sender === "mass" && massPlayer && massPlayer.media) {
    var m = massPlayer.media
    t = { title: m.title, artist: m.artist, album: m.album, coverUrl: safeArtUrl(m.imageUrl), durationMs: m.durationMs }
  }
  return t && t.title ? t : null
}

// Where the sender is in its track, in ms, at `nowMs`; -1 when unknown.
// Roon's position is as of `roonAtMs` (when it was last heard); both run on
// while playing.
function senderPositionMs(sender, roonZone, roonAtMs, massPlayer, nowMs) {
  if (sender === "roon" && roonZone && typeof roonZone.position === "number") {
    var run = roonZoneState(roonZone) === "playing" && roonAtMs > 0 ? Math.max(0, nowMs - roonAtMs) : 0
    return roonZone.position * 1000 + run
  }
  if (sender === "mass" && massPlayer && typeof massPlayer.elapsedMs === "number") {
    var runs = massPlayer.state === "playing" && massPlayer.elapsedAt > 0 ? Math.max(0, nowMs - massPlayer.elapsedAt) : 0
    return massPlayer.elapsedMs + runs
  }
  return -1
}

// Whether the sender can seek: Roon says so per zone; MA while its player
// plays or is paused (idle, after an AirPlay pause, it has no stream to seek).
function senderCanSeek(sender, roonZone, massPlayer) {
  if (sender === "roon") return !!roonZone && roonZone.seek === true
  if (sender === "mass") return !!massPlayer && (massPlayer.state === "playing" || massPlayer.state === "paused")
  return false
}

// Whether the progress bar follows the sender's track (from senderTrack)
// rather than the speaker's: it has a length, and is what the speaker plays,
// or the speaker only has a placeholder.
function senderTimes(np, track) {
  if (!track || !(track.durationMs > 0)) return false
  if (placeholderMetadata(np)) return true
  return String(np.title || "").trim().toLowerCase() === String(track.title || "").trim().toLowerCase()
}

// Settings' volume limits after turning one on, off (-1) or changing it:
// within 0..hardMax, the lowest always under the highest.
function editLimit(limits, which, value, hardMax) {
  var min = limits && limits.min >= 0 ? limits.min : -1
  var max = limits && limits.max >= 0 ? limits.max : -1
  var top = Math.max(1, hardMax || 100)
  var v = Number(value)
  if (!isFinite(v) || v < 0) v = -1
  else v = Math.max(0, Math.min(Math.round(v), top))
  if (which === "min") {
    if (v >= 0) v = Math.max(0, Math.min(v, max >= 0 ? max - 1 : top - 1))
    min = v
  } else {
    if (v >= 0) v = Math.min(top, Math.max(v, min >= 0 ? min + 1 : 1))
    max = v
  }
  return { min: min, max: max }
}

// The state and id of a player's active queue (`player_queues/get_active_queue`),
// or null. After a pause, Music Assistant reports the AirPlay player and its
// queue as `idle`; the queue keeps current_item (docs/api/senders.md M1).
function massQueue(q) {
  if (!q || typeof q !== "object" || typeof q.queue_id !== "string" || typeof q.state !== "string") return null
  var item = q.current_item && typeof q.current_item === "object" ? q.current_item : null
  return {
    id: q.queue_id.slice(0, 200),
    state: q.state.slice(0, 20),
    item: item ? String(item.name || "").slice(0, 300) : ""
  }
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
    senderTakesTransport: senderTakesTransport, pickSender: pickSender, nowPlayingSender: nowPlayingSender, senderTrack: senderTrack, placeholderMetadata: placeholderMetadata, massClock: massClock, senderPositionMs: senderPositionMs, senderCanSeek: senderCanSeek, senderTimes: senderTimes, editLimit: editLimit, massPlayerSummary: massPlayerSummary, isHomeAssistantToken: isHomeAssistantToken,
    massPlayerOptions: massPlayerOptions, massPickPlayer: massPickPlayer, massQueue: massQueue,
    roonZoneState: roonZoneState, roonPickZone: roonPickZone, roonControl: roonControl, isRoonAddress: isRoonAddress,
    parseAvahi: parseAvahi, isIPv4: isIPv4, isValidHost: isValidHost,
    cliampBusName: cliampBusName, isCliampBusName: isCliampBusName, isWiredInput: isWiredInput,
    resolvePlayback: resolvePlayback, safeArtUrl: safeArtUrl, cliampStation: cliampStation
  }
}
