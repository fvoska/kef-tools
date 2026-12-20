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

// A bare AirPlay sender holds the mute; Roon and Music Assistant do not
// (the mute goes to them).
function muteHeldBySource(state) {
  return Model.muteHeldBySource(state.speaker.muted, state.speaker.nowPlaying, sender(state))
}

// Where ui/muteToggle goes: "none" (the source holds the mute), "roon",
// "mass" (the sender that feeds the speaker over AirPlay: it carries the
// sender's mute, and would put its own back over the speaker's) or "speaker".
function muteRoute(state) {
  if (muteHeldBySource(state)) return "none"
  var s = sender(state)
  if (s === "roon" && roonZone(state)) return "roon"
  if (s === "mass" && state.mass.player) return "mass"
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

// ------------------------------------------------------------ the sender

// Who feeds the speaker: "roon" | "mass" | "" (neither, or unknown). Worked
// out while it plays, then held through a pause or stop (sender.held, set
// by the transport effect; Model.nowPlayingSender).
function sender(state) {
  var zone = roonZone(state)
  return Model.nowPlayingSender(state.speaker.source, state.speaker.nowPlaying,
    zone ? { state: Model.roonZoneState(zone), title: zone.title } : null,
    massConfigured(state) ? state.mass.player : null, state.sender.held)
}

// What the sender plays or last played, or null.
function senderTrackAny(state) {
  var s = sender(state)
  return s !== "" ? Model.senderTrack(s, roonZone(state), state.mass.player) : null
}
// The sender's track, shown while the speaker has no real metadata of its
// own (MA's AirPlay stream ends on pause, and on resume sends only
// "cliairplay"), else null.
function senderTrack(state) {
  return Model.placeholderMetadata(state.speaker.nowPlaying) ? senderTrackAny(state) : null
}
// The progress bar and seeking follow the sender while its track is the
// speaker's (or the speaker has only a placeholder).
function senderTiming(state) { return Model.senderTimes(state.speaker.nowPlaying, senderTrackAny(state)) }
function senderSeekable(state) {
  return senderTiming(state) && Model.senderCanSeek(sender(state), roonZone(state), state.mass.player)
}
// Where the sender is in its track at `nowMs`, in ms; -1 when unknown.
function senderPositionMs(state, nowMs) {
  var zone = roonZone(state)
  return Model.senderPositionMs(sender(state),
    zone ? { state: Model.roonZoneState(zone), position: state.roon.position.sec } : null,
    state.roon.position.at, state.mass.player, nowMs)
}

// The card's transport buttons. With a sender set up, a network source
// without controls of its own gets them all: the sender takes them.
function transport(state) {
  var np = state.speaker.nowPlaying
  if ((massConfigured(state) || roonReady(state)) && Model.sourceKind(state.speaker.source) === "network" && !(np && np.controls))
    return { previous: true, next: true, playPause: true, hint: "" }
  return Model.transport(np)
}

// The keyboard's media keys are ours (see Model.mediaKeyOwner).
function ownsMediaKeys(state) {
  return Model.mediaKeyOwner(connected(state), standby(state), state.speaker.source, state.speaker.nowPlaying,
    fromCliamp(state)) !== ""
}

// What the card shows, from whichever side origin picked. Plain data: the
// cliamp position is read in QML; positionFromSender says the position is
// senderPositionMs.
function playback(state) {
  if (fromCliamp(state)) {
    var c = state.cliamp
    return {
      origin: "cliamp",
      title: c.title, artist: c.artist, album: c.album,
      coverUrl: Model.safeArtUrl(c.artUrl),
      durationMs: c.lengthMs,
      playing: c.state === "playing",
      transport: { previous: c.canPrevious, next: c.canNext, playPause: c.canToggle, hint: "" },
      canSeek: c.canSeek && c.lengthMs > 0
    }
  }
  var np = state.speaker.nowPlaying
  var any = senderTrackAny(state)
  var timing = Model.senderTimes(np, any)
  var shown = Model.placeholderMetadata(np) ? any : null
  var common = {
    positionFromSender: timing,
    playing: playing(state),
    transport: transport(state),
    canSeek: timing && Model.senderCanSeek(sender(state), roonZone(state), state.mass.player)
  }
  if (shown) {
    return Object.assign({
      origin: "kef", fromSender: true,
      title: shown.title, artist: shown.artist, album: shown.album, coverUrl: shown.coverUrl,
      durationMs: timing ? any.durationMs : 0
    }, common)
  }
  return Object.assign({
    origin: "kef",
    title: np.title, artist: np.artist, album: np.album, coverUrl: np.coverUrl,
    durationMs: timing ? any.durationMs : np.durationMs
  }, common)
}

// A wired input with nothing better to show: the input's tile, no cover.
function showsInputTile(state) { return isPhysicalInput(state) && !fromCliamp(state) }

// The cover to fetch: the shown track's, unless the input tile shows. Whether
// the bar or the card shows it is a view rule.
function wantedCoverUrl(state) {
  if (showsInputTile(state)) return ""
  return String(playback(state).coverUrl || "")
}

module.exports = {
  showsInputTile: showsInputTile, wantedCoverUrl: wantedCoverUrl,
  connected: connected, standby: standby, acceptsVolumeWrites: acceptsVolumeWrites,
  origin: origin, fromCliamp: fromCliamp,
  isPhysicalInput: isPhysicalInput, playing: playing,
  limitRange: limitRange, limitsActive: limitsActive, availableSources: availableSources, ledColor: ledColor,
  muteHeldBySource: muteHeldBySource, muteRoute: muteRoute, osdPayload: osdPayload,
  massConfigured: massConfigured, massWatch: massWatch, roonReady: roonReady, roonZone: roonZone,
  sender: sender, senderTrackAny: senderTrackAny, senderTrack: senderTrack, senderTiming: senderTiming,
  senderSeekable: senderSeekable, senderPositionMs: senderPositionMs,
  transport: transport, ownsMediaKeys: ownsMediaKeys, playback: playback
}
