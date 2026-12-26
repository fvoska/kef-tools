// Derived facts: pure functions of the state, and the views QML reads.
// QML never computes these rules itself.
var Model = require("../Model.js")
var fansView = require("./tune/fans-view.js")
var eqViews = require("./eq/view.js")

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

// ------------------------------------------------------------ the views
//
// What each surface reads. QML shows them and does not compute these rules.
// Text in a view is not translated: a text is { key, args } (QML shows
// strings.t(key).arg(args[0]).arg(args[1])…; an arg is a string, a number or
// a text of its own) or { text } (shown as it is). null is no text.
// The Music Assistant token is in no view: only whether it is set.

function t(key, args) { return { key: key, args: args || [] } }
function plain(text) { return { text: String(text) } }

// The name of an input: Panel.qml's sourceLabel.
function sourceLabel(state, raw) {
  var kind = Model.sourceKind(raw)
  if (kind === "network") return t("medium." + state.speaker.medium)
  if (kind === "unknown") return plain(raw)
  return t("source." + kind)
}

// The speaker answers, and its track is read.
function ready(state) { return connected(state) && state.speaker.loadedNowPlaying }
function setupNeeded(state) { return state.settings.loaded && state.settings.host === "" }

// Pause, not stop: cliamp, a stream with controls of its own, or one whose
// sender (Roon, Music Assistant) pauses and resumes it. Bare AirPlay can only
// be stopped here and resumed at its source.
function pausable(state) {
  return fromCliamp(state) || !!state.speaker.nowPlaying.controls || sender(state) !== ""
}

function headline(state, pb) {
  if (!ready(state)) return t("loading")
  if (fromCliamp(state) || pb.fromSender) return plain(pb.title)
  var h = Model.headline(state.speaker.nowPlaying, state.speaker.source, state.speaker.medium)
  if (h.key === "headline.input") return t("headline.input", [sourceLabel(state, state.speaker.source)])
  if (h.key === "headline.nothing") return t("headline.nothing")
  return plain(h.arg)
}

// The parts of the line under the track; QML joins them with " · ".
function sourceLine(state) {
  var s = state.speaker
  if (fromCliamp(state)) {
    return [plain("cliamp"), plain(state.cliamp.station), sourceLabel(state, s.source)]
      .filter(function (p) { return p.text !== "" })
  }
  if (isPhysicalInput(state)) return [t(playing(state) ? "input.receiving" : "input.idle")]
  var parts = []
  var from = sender(state)
  if (from) parts.push(t("sender." + from))
  if (s.nowPlaying.serviceName) parts.push(plain(s.nowPlaying.serviceName))
  parts.push(sourceLabel(state, s.source))
  return parts
}

function statusText(state) {
  switch (state.speaker.connection) {
  case "idle": return t("status.noSpeaker")
  case "connecting": return t("status.connecting")
  case "reconnecting": return t("status.reconnecting")
  }
  if (standby(state)) return t("status.standby")
  return t("status.connected", [sourceLabel(state, state.speaker.source)])
}

// The card's clock. kind "speaker": the speaker's playTime; "sender": the
// sender's position (Roon or Music Assistant); "cliamp": QML reads MPRIS.
// clockPositionMs gives the position to show.
function clock(state, pb) {
  var base = { durationMs: pb.durationMs }
  if (pb.origin === "cliamp") return Object.assign({ kind: "cliamp", ms: 0, at: 0, playing: pb.playing }, base)
  if (pb.positionFromSender) {
    // The inputs of Model.senderPositionMs; ms -1 is "not known".
    var from = sender(state)
    var zone = roonZone(state)
    var player = state.mass.player
    if (from === "roon" && zone) {
      return Object.assign({ kind: "sender", ms: state.roon.position.sec * 1000, at: state.roon.position.at,
        playing: Model.roonZoneState(zone) === "playing" }, base)
    }
    if (from === "mass" && player && typeof player.elapsedMs === "number") {
      return Object.assign({ kind: "sender", ms: player.elapsedMs, at: player.elapsedAt,
        playing: player.state === "playing" }, base)
    }
    return Object.assign({ kind: "sender", ms: -1, at: 0, playing: false }, base)
  }
  var pt = state.speaker.playTime
  return Object.assign({ kind: "speaker", ms: pt.ms, at: pt.at, playing: playing(state) }, base)
}

// Where the card's progress bar is at `nowMs`, in ms. The speaker pushes
// playTime about once a second: between pushes it runs on (2 s at most)
// while playing. The sender's clock runs on from its last stamp. For
// "cliamp" QML reads the MPRIS position and gives it as `cliampMs`; it is
// held at 0 … durationMs (0 when not given).
function clockPositionMs(c, nowMs, cliampMs) {
  if (!c) return 0
  if (c.kind === "speaker") {
    var base = c.ms
    if (c.playing && c.at > 0) base += Math.max(0, Math.min(2000, nowMs - c.at))
    return Math.min(base, c.durationMs)
  }
  if (c.kind === "sender") {
    var at = c.ms < 0 ? -1 : c.ms + (c.playing && c.at > 0 ? Math.max(0, nowMs - c.at) : 0)
    return Math.max(0, Math.min(at, c.durationMs))
  }
  if (c.kind === "cliamp") {
    var ms = Number(cliampMs)
    return isFinite(ms) ? Math.max(0, Math.min(Math.round(ms), c.durationMs)) : 0
  }
  return 0
}

// The cover to show, from the one cover state: only once its file is there,
// and only for the cover wanted now (not one of the track before).
function readyCoverFile(state) {
  var c = state.cover
  return c.status === "ready" && c.url === wantedCoverUrl(state) ? c.file : ""
}

// The bar icon: the cover only while playing, else the speaker glyph.
function barView(state) {
  var live = connected(state)
  var sb = standby(state)
  var show = state.settings.barCover && live && !sb && playback(state).playing && !showsInputTile(state)
  return { live: live, standby: sb, dim: !(live && !sb), coverFile: show ? readyCoverFile(state) : "" }
}

function cardView(state) {
  var s = state.speaker
  var live = connected(state)
  var sb = standby(state)
  var isReady = ready(state)
  var pb = playback(state)
  var cliamp = fromCliamp(state)
  var tile = showsInputTile(state)
  var muteHeld = muteHeldBySource(state)
  var range = limitRange(state)
  var limited = limitsActive(state)
  var canPause = pausable(state)
  var led = ledColor(state)
  var drives = live || cliamp
  return {
    name: s.deviceName,
    live: live,
    standby: sb,
    ready: isReady,
    setupNeeded: setupNeeded(state),
    // The header's speaker glyph and LED: bright while on.
    awake: live && !sb,
    ledColor: live && led !== "" ? led : "",
    status: statusText(state),
    power: { shown: state.settings.host !== "", on: live && !sb, busy: !live,
      label: t(live && sb ? "power.on" : "power.standby") },
    // The standby page in place of the player.
    standbyShown: live && sb,
    headline: headline(state, pb),
    sourceLine: sourceLine(state),
    playback: {
      origin: pb.origin, fromSender: !!pb.fromSender,
      title: pb.title, artist: pb.artist, album: pb.album, durationMs: pb.durationMs,
      playing: pb.playing, transport: pb.transport, canSeek: !!pb.canSeek, positionFromSender: !!pb.positionFromSender
    },
    coverFile: tile ? "" : readyCoverFile(state),
    showsInputTile: tile,
    inputGlyph: tile ? Model.sourceGlyph(s.source, s.medium) : "",
    clock: clock(state, pb),
    showsProgress: isReady && !sb && pb.durationMs > 0,
    showsTransport: isReady && !sb && !tile,
    controls: {
      previous: drives && pb.transport.previous,
      next: drives && pb.transport.next,
      playPause: drives && pb.transport.playPause
    },
    pausable: canPause,
    playPauseLabel: t(pb.playing ? (canPause ? "transport.pause" : "transport.stop") : "transport.play"),
    hint: pb.transport.hint !== "" ? t(pb.transport.hint) : null,
    volumeEnabled: isReady && !sb,
    volume: s.volume,
    maxVolume: s.maxVolume,
    muted: s.muted,
    muteHeld: muteHeld,
    canMute: live && !muteHeld,
    muteLabel: t(muteHeld ? "mute.heldBySource" : (s.muted ? "mute.off" : "mute.on")),
    limitRange: range,
    limitsActive: limited,
    // The slider's marks; null is no limit.
    limitLow: state.settings.limitMin >= 0 ? range.min : null,
    limitHigh: state.settings.limitMax >= 0 ? range.max : null,
    volumeNote: muteHeld ? t("mute.heldBySource") : (limited ? t("volume.limited", [range.min, range.max]) : null),
    sourcesEnabled: live,
    sources: availableSources(state).map(function (raw) {
      var active = live && s.source === raw && !sb
      var held = live && s.switchingSource && !active
      var label = sourceLabel(state, raw)
      return {
        raw: raw, active: active, held: held, label: label, glyph: Model.sourceGlyph(raw, s.medium),
        tip: active ? t("source.current", [label])
          : (held ? t("source.switching") : (live && sb ? t("source.wake", [label]) : t("source.switch", [label])))
      }
    }),
    lastError: s.lastError
  }
}

function massStatusText(state) {
  if (!massConfigured(state)) return t("mass.off")
  switch (state.mass.status) {
  case "checking": return t("mass.checking")
  case "ok": return t("mass.ok", [state.mass.playerName])
  case "noPlayer": case "chosenGone": case "keyring": case "auth": case "haToken": case "unreachable":
    return t("mass." + state.mass.status)
  }
  return null
}

function roonStatusText(state) {
  var r = state.roon
  switch (r.status) {
  case "starting": return t("roon.starting")
  case "searching": return t("roon.searching")
  case "connecting": return t("roon.connecting", [r.detail])
  case "awaiting": return t("roon.awaiting", [r.core])
  case "connected":
    var zone = roonZone(state)
    if (zone) return t("roon.connectedZone", [r.core, zone.name])
    return state.settings.roon.zone !== "" ? t("roon.zoneGone") : t("roon.noZone", [r.core, state.speaker.deviceName])
  case "disconnected": return t("roon.disconnected", [r.detail])
  case "failed": return t("roon.failed", [r.detail])
  }
  return null
}

// A dropdown: automatic first, then the list, then the chosen one if it is gone.
function options(chosen, auto, list, gone) {
  var out = [{ value: "", label: auto }]
  var known = false
  list.forEach(function (o) {
    if (o.value === chosen) known = true
    out.push(o)
  })
  if (chosen !== "" && !known) out.push({ value: chosen, label: t(gone) })
  return out
}

// env: { logPath, roonHelper } (the ports' paths).
function settingsView(state, env) {
  var st = state.settings
  var m = state.mass
  var zone = roonZone(state)
  var players = m.players.map(function (p) { return { id: p.id, name: p.name, matches: !!p.matches } })
  var zones = state.roon.zones.map(function (z) { return { id: String(z.id), name: String(z.name) } })
  var e = env || {}
  return {
    open: state.ui.settingsOpen,
    loaded: st.loaded,
    setupNeeded: setupNeeded(state),
    host: st.host,
    deviceName: state.speaker.deviceName,
    volumeStep: st.volumeStep,
    // The two limit fields: the lowest under the highest, both within the maximum.
    limits: {
      min: st.limitMin, max: st.limitMax,
      minRange: { from: 0, to: st.limitMax >= 0 ? st.limitMax - 1 : state.speaker.maxVolume - 1 },
      maxRange: { from: st.limitMin >= 0 ? st.limitMin + 1 : 1, to: state.speaker.maxVolume }
    },
    maxVolume: state.speaker.maxVolume,
    cliamp: st.cliamp,
    barCover: st.barCover,
    mass: {
      url: st.mass.url,
      tokenSet: m.token !== "",
      // Something to remove: a URL or a token.
      anySet: st.mass.url !== "" || m.token !== "",
      configured: massConfigured(state),
      status: m.status,
      statusText: massStatusText(state),
      problem: ["auth", "haToken", "unreachable", "chosenGone", "keyring"].indexOf(m.status) >= 0,
      playerName: m.playerName,
      players: players,
      player: st.mass.player,
      options: options(st.mass.player,
        st.mass.player === "" && m.playerName !== "" ? t("mass.autoNamed", [m.playerName]) : t("mass.auto"),
        players.map(function (p) { return { value: p.id, label: p.matches ? t("mass.thisSpeaker", [p.name]) : plain(p.name) } }),
        "mass.gonePlayer")
    },
    roon: {
      enabled: st.roon.enabled,
      address: st.roon.address,
      zone: st.roon.zone,
      status: state.roon.status,
      detail: state.roon.detail,
      core: state.roon.core,
      ready: roonReady(state),
      statusText: roonStatusText(state),
      problem: state.roon.status === "failed" || state.roon.status === "awaiting",
      zones: zones,
      zoneOptions: options(st.roon.zone,
        st.roon.zone === "" && zone ? t("roon.autoNamed", [zone.name]) : t("roon.auto"),
        zones.map(function (z) { return { value: z.id, label: plain(z.name) } }),
        "roon.goneZone"),
      // Only with the service that uses it (effects/media-service.js).
      mediaZoneShown: roonReady(state) && state.ui.mediaService,
      mediaZone: st.roon.mediaZone,
      mediaZoneOptions: options(st.roon.mediaZone, t("roon.mediaZoneOff"),
        zones.map(function (z) {
          // A group is named after its first output ("Desk + 1"): keep that
          // output's name, which bin/roon-mpris also finds in a group.
          var name = z.name.replace(/ \+ \d+$/, "")
          return { value: name, label: plain(name) }
        }),
        "roon.goneZone")
    },
    logPath: String(e.logPath || ""),
    fans: fansView.settingsView(state),
    roonHelper: String(e.roonHelper || "")
  }
}

// The IPC `status` answer (today's Service.qml status()), at `nowMs`.
function statusView(state, nowMs) {
  var s = state.speaker
  var st = state.settings
  var pb = playback(state)
  var zone = roonZone(state)
  var player = state.mass.player
  var c = state.cliamp
  return {
    host: st.host, connection: s.connection, name: s.deviceName, status: s.status,
    roon: st.roon.enabled ? { status: state.roon.status, core: state.roon.core, zone: zone ? zone.name : "",
      state: zone ? zone.state : "", title: zone ? zone.title : "" } : null,
    musicAssistant: massConfigured(state) ? { url: st.mass.url, status: state.mass.status, player: state.mass.playerName,
      state: player ? player.state : "", title: player ? player.title : "" } : null,
    source: s.source, sender: sender(state), volume: s.volume, muted: s.muted, state: s.nowPlaying.state,
    title: s.nowPlaying.title, artist: s.nowPlaying.artist,
    positionMs: pb.positionFromSender ? senderPositionMs(state, nowMs) : s.playTime.ms,
    durationMs: pb.durationMs, canSeek: pb.canSeek,
    origin: origin(state), cliamp: c.present ? {
      bus: c.bus, state: c.state, title: c.title,
      artist: pb.artist, station: c.station, enabled: st.cliamp
    } : null
  }
}

// What the IPC functions may do now. A key the speaker cannot take answers
// "unavailable" at once (bin/kef-now then uses the system volume).
function ipc(state) {
  var writes = acceptsVolumeWrites(state)
  return {
    canStepVolume: writes,
    canMute: writes && !muteHeldBySource(state),
    ownsMediaKeys: ownsMediaKeys(state),
    canPower: connected(state),
    canSeek: !!playback(state).canSeek,
    canSetVolume: connected(state)
  }
}

// The streamed views (store.views$). The status is asked for, not streamed.
function views(state, env) {
  return { bar: barView(state), card: cardView(state), settings: settingsView(state, env),
    eq: eqViews.eqView(state), live: eqViews.liveView(state) }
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
  transport: transport, ownsMediaKeys: ownsMediaKeys, playback: playback,
  ready: ready, setupNeeded: setupNeeded, pausable: pausable, clockPositionMs: clockPositionMs,
  barView: barView, cardView: cardView, settingsView: settingsView, statusView: statusView, ipc: ipc, views: views
}
