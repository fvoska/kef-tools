import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import qs.Commons
import "Model.js" as Model

// One connection to the speaker for the whole shell, shared by the bar widget
// on every monitor and by the IPC the volume hotkeys call. The same store as
// the macOS app's SpeakerStore: subscribe to the event queue, long-poll it,
// re-read everything on (re)connect, coalesce volume writes, and ignore the
// echo of our own writes so a slider being dragged does not jump back.
//
// Network: plain HTTP to the speaker's address on the LAN, nothing else. The
// long poll holds one request open (10 s at a time) while a speaker is set.
Item {
  id: root

  property var shell: null
  property var manifest: null

  // ------------------------------------------------------------ settings

  // Hand-editable settings, in the XDG config directory: ~/.config/kef-now/settings.json.
  readonly property string configDir: (Quickshell.env("XDG_CONFIG_HOME") || (Quickshell.env("HOME") + "/.config")) + "/kef-now"
  property string host: ""
  property int volumeStep: Model.defaultStep
  // Optional slider and hotkey limits; -1 is off.
  property int limitMin: -1
  property int limitMax: -1
  // Show cliamp's track (and drive its transport) while it feeds a wired input.
  property bool cliampEnabled: true
  // Show the playing track's cover in place of the bar icon, as the macOS menu bar does.
  property bool barCoverEnabled: true
  property bool settingsLoaded: false

  readonly property var limitRange: Model.limitRange(maxVolume, limitMin >= 0 ? limitMin : null, limitMax >= 0 ? limitMax : null)
  readonly property bool limitsActive: limitMin >= 0 || limitMax >= 0

  function saveSettings() {
    mkdirProc.running = true
  }

  function setHost(next) {
    var h = String(next || "").trim()
    if (h !== "" && !Model.isValidHost(h)) return false
    host = h
    saveSettings()
    return true
  }

  function setVolumeStep(step) {
    volumeStep = Model.clampStep(step)
    saveSettings()
  }

  function setCliampEnabled(on) {
    cliampEnabled = !!on
    saveSettings()
  }

  function setBarCoverEnabled(on) {
    barCoverEnabled = !!on
    saveSettings()
  }

  function setLimits(minValue, maxValue) {
    limitMin = minValue === null || minValue === undefined || minValue < 0 ? -1 : Math.round(minValue)
    limitMax = maxValue === null || maxValue === undefined || maxValue < 0 ? -1 : Math.round(maxValue)
    saveSettings()
  }

  Process {
    id: mkdirProc
    command: ["mkdir", "-p", root.configDir]
    onExited: settingsFile.setText(JSON.stringify({
      host: root.host, volumeStep: root.volumeStep, limitMin: root.limitMin, limitMax: root.limitMax,
      cliamp: root.cliampEnabled, barCover: root.barCoverEnabled
    }, null, 2) + "\n")
  }

  FileView {
    id: settingsFile
    path: root.configDir + "/settings.json"
    watchChanges: true
    atomicWrites: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.applySettings(text())
    // First run: write the defaults, so there is a file to watch for hand edits.
    onLoadFailed: { root.applySettings(""); root.saveSettings() }
  }

  function applySettings(text) {
    var s = {}
    try { s = JSON.parse(text || "{}") || {} } catch (e) { s = {} }
    var h = typeof s.host === "string" && Model.isValidHost(s.host) ? s.host.trim() : ""
    volumeStep = Model.clampStep(s.volumeStep === undefined ? Model.defaultStep : s.volumeStep)
    limitMin = typeof s.limitMin === "number" && s.limitMin >= 0 ? Math.round(s.limitMin) : -1
    limitMax = typeof s.limitMax === "number" && s.limitMax >= 0 ? Math.round(s.limitMax) : -1
    cliampEnabled = s.cliamp !== false
    log("info", "settings: step " + volumeStep + ", limits " + limitMin + ".." + limitMax
      + ", cliamp " + (cliampEnabled ? "on" : "off") + ", bar cover " + (s.barCover !== false ? "on" : "off"))
    barCoverEnabled = s.barCover !== false
    settingsLoaded = true
    if (h !== host) {
      log("info", "speaker " + (h || "(none)"))
      host = h
    }
  }

  onHostChanged: restart()

  // ------------------------------------------------------------ log

  // ~/.local/state/kef-now/kef-now.log: what the plugin did and what the speaker
  // answered, newest 2000 lines, kept across restarts. Settings → Log opens or
  // copies it.
  readonly property string stateDir: (Quickshell.env("XDG_STATE_HOME") || (Quickshell.env("HOME") + "/.local/state")) + "/kef-now"
  readonly property string logPath: stateDir + "/kef-now.log"
  readonly property int logLimit: 2000
  property var logLines: []
  property bool logLoaded: false
  property var afterLogSave: []

  function pad(n, w) { var t = String(n); while (t.length < (w || 2)) t = "0" + t; return t }
  function stamp() {
    var d = new Date()
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " "
      + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) + "." + pad(d.getMilliseconds(), 3)
  }

  // level: info | warn | error. One line each; newlines in `msg` are flattened.
  function log(level, msg) {
    var text = String(msg).replace(/[\r\n]+/g, " ").slice(0, 600)
    var line = stamp() + " " + (level + "     ").slice(0, 5) + " " + text
    var lines = logLines.slice()
    lines.push(line)
    if (lines.length > logLimit) lines = lines.slice(lines.length - logLimit)
    logLines = lines
    if (level === "error" || level === "warn") console.warn("kef-now: " + text)
    if (logLoaded) logFlush.restart()
  }

  function logText() { return logLines.join("\n") + (logLines.length ? "\n" : "") }

  // Write the log now, then run `then` once it is on disk.
  function saveLog(then) {
    if (then) afterLogSave = afterLogSave.concat([then])
    logFlush.stop()
    logMkdir.running = true
  }

  function openLog() {
    log("info", "log opened in the editor")
    saveLog(function() { openLogProc.running = true })
  }

  function copyLog() {
    log("info", "log copied to the clipboard")
    saveLog(function() { copyLogProc.running = true })
  }

  Timer { id: logFlush; interval: 1000; onTriggered: root.saveLog(null) }

  Process {
    id: logMkdir
    command: ["mkdir", "-p", root.stateDir]
    onExited: logFile.setText(root.logText())
  }

  FileView {
    id: logFile
    path: root.logPath
    atomicWrites: true
    printErrors: false
    blockLoading: false
    onLoaded: root.startLog(text())
    onLoadFailed: root.startLog("")
    onSaved: root.runAfterLogSave()
    onSaveFailed: { console.warn("kef-now: could not write " + root.logPath); root.runAfterLogSave() }
  }

  function startLog(previous) {
    if (logLoaded) return
    var old = String(previous || "").split("\n").filter(function(l) { return l !== "" })
    logLines = old.concat(logLines).slice(-logLimit)
    logLoaded = true
    logFlush.restart()
  }

  function runAfterLogSave() {
    var todo = afterLogSave
    afterLogSave = []
    todo.forEach(function(f) { f() })
  }

  Process {
    id: openLogProc
    command: ["omarchy", "launch", "editor", root.logPath]
  }

  // The file goes in on stdin; its path is an argument, never part of the script.
  Process {
    id: copyLogProc
    command: ["sh", "-c", "wl-copy < \"$1\"", "kef-now", root.logPath]
    onExited: function(code) { if (code !== 0) root.log("warn", "wl-copy failed (exit " + code + ")") }
  }


  // ------------------------------------------------------------ state

  // "idle" (no speaker set), "connecting", "connected", "reconnecting"
  property string connection: "idle"
  property string connectionDetail: ""
  property int volume: 0
  property int maxVolume: 100
  property bool muted: false
  property string source: "unknown"
  property string networkMedium: "unknown"
  property string speakerStatus: ""
  property var nowPlaying: Model.emptyNowPlaying()
  property int playTimeMs: 0
  // Where the speaker's playTime was last heard, to run the clock between events.
  property double playTimeAt: 0
  property string deviceName: ""
  property bool hasLoadedNowPlaying: false
  property string lastError: ""
  property bool switchingSource: false

  readonly property bool standby: speakerStatus === "standby"
  readonly property bool connected: connection === "connected"
  readonly property bool ready: connected && hasLoadedNowPlaying
  readonly property bool acceptsVolumeWrites: connected && !standby
  readonly property bool muteHeldBySource: Model.muteHeldBySource(muted, nowPlaying)
  readonly property bool isPhysicalInput: Model.isPhysicalInput(nowPlaying)
  readonly property bool playing: nowPlaying.state === "playing"
  readonly property var transport: Model.transport(nowPlaying)
  readonly property var availableSources: Model.availableSources(source)
  readonly property string ledColor: Model.ledColor(source, standby, nowPlaying.serviceID)

  // ------------------------------------------------------------ HTTP

  // Bumped on every (re)start: callbacks from an older connection are dropped.
  property int generation: 0
  property string queueId: ""
  property int backoff: 1
  property var pollXhr: null

  function baseUrl() { return "http://" + host + ":80" }

  // cb(ok, json, status, text)
  function request(method, path, body, timeoutMs, cb) {
    var gen = generation
    var xhr = new XMLHttpRequest()
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== XMLHttpRequest.DONE) return
      if (gen !== root.generation) return
      var text = String(xhr.responseText || "")
      if (text.length > 512 * 1024) { cb(false, null, xhr.status, "response too large"); return }
      var json = null
      var parsed = text === ""
      try { if (text !== "") { json = JSON.parse(text); parsed = true } } catch (e) { json = null }
      // Some writes (player:player/control) answer 200 with the body `null`: still a success.
      cb(xhr.status >= 200 && xhr.status < 300 && parsed, json, xhr.status, text)
    }
    xhr.open(method, baseUrl() + path)
    xhr.timeout = timeoutMs
    if (body !== undefined && body !== null) {
      xhr.setRequestHeader("Content-Type", "application/json")
      xhr.send(JSON.stringify(body))
    } else {
      xhr.send()
    }
    return xhr
  }

  function getData(path, cb) {
    request("GET", "/api/getData?path=" + encodeURIComponent(path) + "&roles=value", null, 15000, cb)
  }

  function setData(path, roles, value, cb) {
    request("POST", "/api/setData", { path: path, roles: roles, value: value }, 15000, cb)
  }

  // ------------------------------------------------------------ event loop

  function restart() {
    generation++
    if (pollXhr) { try { pollXhr.abort() } catch (e) {} pollXhr = null }
    retryTimer.stop()
    queueId = ""
    backoff = 1
    hasLoadedNowPlaying = false
    lastError = ""
    if (host === "") { connection = "idle"; return }
    connection = "connecting"
    log("info", "connecting to " + host)
    subscribe()
  }

  function subscribe() {
    var entries = Model.subscribedPaths.map(function(p) { return { path: p, type: "itemWithValue" } })
    request("POST", "/api/event/modifyQueue", { subscribe: entries, unsubscribe: [] }, 15000, function(ok, json, status, text) {
      if (!ok || typeof json !== "string" || json === "") {
        log("warn", "subscribe failed: " + (status ? "HTTP " + status : "no answer") + " " + String(text || "").slice(0, 200))
        disconnected(status ? "HTTP " + status : "no answer")
        return
      }
      queueId = json
      log("info", "connected, event queue " + json)
      backoff = 1
      connection = "connected"
      connectionDetail = ""
      refreshAll()
      poll()
    })
  }

  function poll() {
    if (queueId === "") return
    var gen = generation
    pollXhr = request("GET", "/api/event/pollQueue?queueId=" + encodeURIComponent(queueId) + "&timeout=10", null, 15000, function(ok, json, status) {
      pollXhr = null
      if (!ok || !Array.isArray(json)) { disconnected(status ? "HTTP " + status : "no answer"); return }
      for (var i = 0; i < json.length && i < 200; i++) {
        var item = json[i]
        if (item && typeof item.path === "string") apply(item.path, item.itemValue)
      }
      if (gen === generation) poll()
    })
  }

  function disconnected(reason) {
    if (connection !== "reconnecting") log("warn", "lost the speaker: " + reason)
    else log("info", "still unreachable (" + reason + "), next try in " + backoff + " s")
    queueId = ""
    connection = "reconnecting"
    connectionDetail = String(reason || "")
    retryTimer.interval = backoff * 1000
    backoff = Math.min(backoff * 2, 15)
    retryTimer.restart()
  }

  Timer {
    id: retryTimer
    repeat: false
    onTriggered: if (root.host !== "") root.subscribe()
  }

  function refreshAll() {
    Model.subscribedPaths.forEach(function(path) {
      getData(path, function(ok, json, status, text) {
        if (ok) apply(path, Model.unwrap(json))
        else log("warn", "read " + path + " failed: " + (status ? "HTTP " + status : "no answer") + " " + String(text || "").slice(0, 200))
      })
    })
  }

  // ------------------------------------------------------------ applying

  // path -> [{ value, at }] for writes whose echo is still expected.
  property var expectedEchoes: ({})
  readonly property int echoTtlMs: 2000

  function consumeEcho(path, value) {
    var pending = expectedEchoes[path]
    if (!pending) return false
    var now = Date.now()
    pending = pending.filter(function(e) { return now - e.at <= root.echoTtlMs })
    var index = -1
    for (var i = 0; i < pending.length; i++) if (Model.sameValue(pending[i].value, value)) { index = i; break }
    if (index >= 0) pending.splice(index, 1)
    if (pending.length === 0) delete expectedEchoes[path]
    else expectedEchoes[path] = pending
    return index >= 0
  }

  function expectEcho(path, value) {
    var list = expectedEchoes[path] || []
    list.push({ value: value, at: Date.now() })
    expectedEchoes[path] = list
  }

  function discardEcho(path, value) {
    var list = expectedEchoes[path]
    if (!list) return
    for (var i = 0; i < list.length; i++) if (Model.sameValue(list[i].value, value)) { list.splice(i, 1); break }
    if (list.length === 0) delete expectedEchoes[path]
  }

  function apply(path, value) {
    if (consumeEcho(path, value)) return
    var v = value || {}
    switch (path) {
    case Model.paths.volume:
      if (typeof v.i32_ === "number") volume = Math.round(v.i32_)
      break
    case Model.paths.mute:
      if (typeof v.bool_ === "boolean") muted = v.bool_
      break
    case Model.paths.maximumVolume:
      if (typeof v.i32_ === "number" && v.i32_ > 0) maxVolume = Math.round(v.i32_)
      break
    case Model.paths.physicalSource:
      if (typeof v.kefPhysicalSource === "string") source = v.kefPhysicalSource.slice(0, 40)
      break
    case Model.paths.speakerStatus:
      speakerStatus = typeof v.kefSpeakerStatus === "string" ? v.kefSpeakerStatus.slice(0, 40) : ""
      break
    case Model.paths.deviceName:
      if (typeof v.string_ === "string") deviceName = v.string_.slice(0, 80)
      break
    case Model.paths.playerData:
      nowPlaying = Model.parseNowPlaying(v)
      hasLoadedNowPlaying = true
      break
    case Model.paths.playTime:
      if (typeof v.i64_ === "number") { playTimeMs = v.i64_; playTimeAt = Date.now() }
      break
    case Model.paths.networkInfo:
      networkMedium = Model.networkMedium(v)
      break
    }
  }

  // ------------------------------------------------------------ writes

  function write(path, roles, value, trackEcho, cb) {
    var what = path + " " + roles + " " + JSON.stringify(value)
    if (!connected) { log("warn", "write skipped, not connected: " + what); if (cb) cb(false); return }
    if (roles === "value" && trackEcho) expectEcho(path, value)
    var quiet = path === Model.paths.volume  // volume drags write many times a second
    if (!quiet) log("info", "write " + what)
    setData(path, roles, value, function(ok, json, status, text) {
      var answer = (status ? "HTTP " + status : "no answer") + (text ? " " + String(text).slice(0, 200) : "")
      if (ok) {
        lastError = ""
        if (!quiet) log("info", "  -> " + answer)
      } else {
        if (roles === "value" && trackEcho) discardEcho(path, value)
        lastError = "Write to " + path + " failed" + (status ? " (HTTP " + status + ")" : "")
        log("error", "write " + what + " failed: " + answer)
      }
      if (cb) cb(ok)
    })
  }

  // Coalesced: one write in flight, the newest value next, 100 ms apart.
  property int pendingVolume: -1
  property bool volumeWriting: false

  function setVolume(value) {
    var clamped = Math.min(Math.max(Math.round(value), 0), maxVolume)
    volume = clamped
    pendingVolume = clamped
    if (!volumeWriting && !volumeGap.running) flushVolume()
  }

  function flushVolume() {
    if (pendingVolume < 0) return
    var next = pendingVolume
    pendingVolume = -1
    volumeWriting = true
    write(Model.paths.volume, "value", Model.i32(next), true, function(ok) {
      volumeWriting = false
      if (!ok) revertVolume()
      volumeGap.restart()
    })
  }

  Timer {
    id: volumeGap
    interval: 100
    onTriggered: root.flushVolume()
  }

  function revertVolume() {
    getData(Model.paths.volume, function(ok, json) {
      var v = Model.unwrap(json)
      if (ok && v && typeof v.i32_ === "number") volume = Math.round(v.i32_)
    })
  }

  function toggleMute() {
    if (muteHeldBySource) return
    var target = !muted
    muted = target
    write(Model.paths.mute, "value", Model.boolEnvelope(target), true, function(ok) { if (!ok) muted = !target })
  }

  readonly property bool ownsMediaKeys: Model.mediaKeyOwner(connected, standby, source, nowPlaying, fromCliamp) !== ""

  // What changed, as the speaker (or cliamp) reports it.
  // The shell hands the manifest over after the service is created.
  onManifestChanged: if (manifest && manifest.version) log("info", "plugin version " + manifest.version)
  onConnectionChanged: log("info", "connection: " + connection + (connectionDetail ? " (" + connectionDetail + ")" : ""))
  onSourceChanged: log("info", "input: " + source)
  onSpeakerStatusChanged: log("info", "status: " + speakerStatus)
  onMutedChanged: log("info", "mute: " + (muted ? "on" : "off"))
  onOriginChanged: log("info", "showing: " + (origin === "cliamp" ? "cliamp" : "the speaker"))
  onCliampStateChanged: log("info", "cliamp: " + (cliampState || "gone"))
  property string loggedTrack: ""
  onNowPlayingChanged: {
    var np = nowPlaying || {}
    var t = [np.state, np.serviceName || np.serviceID, np.title, np.artist].filter(function(x) { return !!x }).join(" · ")
    if (t !== loggedTrack) { loggedTrack = t; log("info", "now playing: " + (t || "(nothing)")) }
  }
  onLastErrorChanged: if (lastError !== "") log("error", "shown in the card: " + lastError)

  function playPause() {
    log("info", "play/pause -> " + (fromCliamp ? "cliamp" : "speaker (" + (transport.playPause ? Model.playPauseCommand(nowPlaying) : "not available") + ")"))
    if (fromCliamp) { if (cliampPlayer.canTogglePlaying) cliampPlayer.togglePlaying(); return }
    if (!transport.playPause) return
    write(Model.paths.playerControl, "activate", Model.control(Model.playPauseCommand(nowPlaying)), false)
  }
  function next() {
    log("info", "next -> " + (fromCliamp ? "cliamp" : "speaker" + (transport.next ? "" : " (not available)")))
    if (fromCliamp) { if (cliampPlayer.canGoNext) cliampPlayer.next(); return }
    if (transport.next) write(Model.paths.playerControl, "activate", Model.control("next"), false)
  }
  function previous() {
    log("info", "previous -> " + (fromCliamp ? "cliamp" : "speaker" + (transport.previous ? "" : " (not available)")))
    if (fromCliamp) { if (cliampPlayer.canGoPrevious) cliampPlayer.previous(); return }
    if (transport.previous) write(Model.paths.playerControl, "activate", Model.control("previous"), false)
  }

  // Only cliamp can seek; the speaker API has none.
  function seekTo(ms) {
    if (!fromCliamp || !playback.canSeek) return
    cliampPlayer.position = Math.max(0, Math.min(ms, playback.durationMs)) / 1000
  }

  // Power on by writing speakerStatus, off by selecting the standby source,
  // as the KEF Connect app does. The new status arrives through the queue.
  function togglePower() {
    log("info", "power: " + (standby ? "wake" : "standby"))
    if (standby) write(Model.paths.speakerStatus, "value", Model.statusEnvelope("powerOn"), false)
    else write(Model.paths.physicalSource, "value", Model.sourceEnvelope("standby"), false)
  }

  // Switching inputs in quick succession confuses the speaker, so a switch
  // holds the row for two seconds. Selecting an input in standby wakes it.
  function selectSource(raw) {
    if (raw === source && !standby) return
    if (switchingSource || !Model.isSelectableSource(raw)) return
    log("info", "select input: " + raw)
    write(Model.paths.physicalSource, "value", Model.sourceEnvelope(raw), false, function(ok) {
      if (!ok) return
      switchingSource = true
      sourceCooldown.restart()
    })
  }

  Timer {
    id: sourceCooldown
    interval: 2000
    onTriggered: root.switchingSource = false
  }

  // ------------------------------------------------------------ hotkeys

  function stepVolume(direction) {
    if (!acceptsVolumeWrites) return false
    var target = Model.stepVolume(volume, direction, volumeStep, maxVolume,
                                  limitMin >= 0 ? limitMin : null, limitMax >= 0 ? limitMax : null)
    setVolume(target)
    showOsd()
    return true
  }

  function hotkeyMute() {
    if (!acceptsVolumeWrites || muteHeldBySource) return false
    toggleMute()
    showOsd()
    return true
  }

  // The OS volume is bypassed, so Omarchy's own OSD shows the speaker's level.
  function showOsd() {
    var payload = muted
      ? { icon: "volume-muted", message: deviceName || "KEF", duration: "1200" }
      : { icon: "", value: String(volume), max: String(Math.max(1, maxVolume)), progressText: String(volume), duration: "1200" }
    Quickshell.execDetached(["omarchy-shell", "-q", "osd", "show", JSON.stringify(payload)])
  }

  // ------------------------------------------------------------ cliamp

  // cliamp, the terminal music player, publishes MPRIS. While it plays into a
  // wired input of the speaker (USB, optical…), the speaker itself only knows
  // "USB input", so the card shows cliamp's track and its buttons drive cliamp.
  readonly property var mprisPlayers: Mpris.players ? Mpris.players.values : []
  // With more than one cliamp running, a playing one wins, then a paused one.
  readonly property var cliampPlayer: {
    var best = null
    var bestRank = -1
    for (var i = 0; i < mprisPlayers.length; i++) {
      var p = mprisPlayers[i]
      if (!p || !Model.isCliampBusName(p.dbusName)) continue
      var rank = p.playbackState === MprisPlaybackState.Playing ? 2 : (p.playbackState === MprisPlaybackState.Paused ? 1 : 0)
      if (rank > bestRank) { best = p; bestRank = rank }
    }
    return best
  }
  readonly property string cliampState: !cliampPlayer ? ""
    : (cliampPlayer.playbackState === MprisPlaybackState.Playing ? "playing"
    : (cliampPlayer.playbackState === MprisPlaybackState.Paused ? "paused" : "stopped"))
  readonly property string cliampTitle: cliampPlayer ? String(cliampPlayer.trackTitle || "").slice(0, 300) : ""
  readonly property string origin: Model.resolvePlayback(cliampEnabled, standby, source, nowPlaying,
    { present: cliampPlayer !== null, state: cliampState, title: cliampTitle })
  readonly property bool fromCliamp: origin === "cliamp" && cliampPlayer !== null

  // The radio station, which MPRIS does not carry: read once per track.
  property string cliampStation: ""
  onCliampTitleChanged: refreshCliampStation()
  onFromCliampChanged: refreshCliampStation()

  function refreshCliampStation() {
    if (!fromCliamp) { cliampStation = ""; return }
    if (!stationProc.running) stationProc.running = true
  }

  Process {
    id: stationProc
    command: ["cliamp", "status", "--json"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.cliampStation = Model.cliampStation(String(text || "").slice(0, 64 * 1024))
    }
  }

  // What the card shows, from whichever side resolvePlayback picked.
  readonly property var playback: fromCliamp ? {
    origin: "cliamp",
    title: cliampTitle,
    artist: String(cliampPlayer.trackArtist || "").slice(0, 300),
    album: String(cliampPlayer.trackAlbum || "").slice(0, 300),
    coverUrl: Model.safeArtUrl(cliampPlayer.trackArtUrl),
    durationMs: cliampPlayer.lengthSupported ? Math.max(0, Math.round(cliampPlayer.length * 1000)) : 0,
    playing: cliampState === "playing",
    transport: { previous: cliampPlayer.canGoPrevious, next: cliampPlayer.canGoNext,
                 playPause: cliampPlayer.canTogglePlaying, hint: "" },
    canSeek: cliampPlayer.canSeek && cliampPlayer.lengthSupported
  } : {
    origin: "kef",
    title: nowPlaying.title,
    artist: nowPlaying.artist,
    album: nowPlaying.album,
    coverUrl: nowPlaying.coverUrl,
    durationMs: nowPlaying.durationMs,
    playing: playing,
    transport: transport,
    canSeek: false
  }

  // MPRIS position is not pushed: the card's clock timer pokes it, and
  // bindings read cliampElapsedMs().
  function pokeCliampPosition() {
    if (fromCliamp && cliampPlayer.positionSupported) cliampPlayer.positionChanged()
  }

  function cliampElapsedMs() {
    if (!fromCliamp || !cliampPlayer.positionSupported) return 0
    return Math.max(0, Math.round(cliampPlayer.position * 1000))
  }

  // Called by bin/kef-now and Hyprland bindings: `omarchy-shell kef-now volumeUp`.
  // A key the speaker cannot take answers "unavailable", so the caller can
  // hand it to the system volume instead.
  ShellIpc {
    target: "kef-now"
    function volumeUp(): string { return root.stepVolume("up") ? "ok" : "unavailable" }
    function volumeDown(): string { return root.stepVolume("down") ? "ok" : "unavailable" }
    function mute(): string { return root.hotkeyMute() ? "ok" : "unavailable" }
    // "unavailable" hands the media key on to Omarchy's media service (bin/kef-now).
    function playPause(): string {
      if (!root.ownsMediaKeys) { root.log("info", "media key playPause: not the speaker's, handed to Omarchy"); return "unavailable" }
      root.playPause(); return "ok"
    }
    function next(): string {
      if (!root.ownsMediaKeys) { root.log("info", "media key next: not the speaker's, handed to Omarchy"); return "unavailable" }
      root.next(); return "ok"
    }
    function previous(): string {
      if (!root.ownsMediaKeys) { root.log("info", "media key previous: not the speaker's, handed to Omarchy"); return "unavailable" }
      root.previous(); return "ok"
    }
    function power(): string { if (!root.connected) return "unavailable"; root.togglePower(); return "ok" }
    function setVolume(value: string): string {
      var n = parseInt(value, 10)
      if (isNaN(n) || !root.connected) return "unavailable"
      root.setVolume(n)
      return "ok"
    }
    // Seconds from the start of the track; cliamp only (the speaker cannot seek).
    function seek(seconds: string): string {
      var n = parseFloat(seconds)
      if (isNaN(n) || !root.fromCliamp || !root.playback.canSeek) return "unavailable"
      root.seekTo(Math.round(n * 1000))
      return "ok"
    }
    function reload(): string { settingsFile.reload(); return "ok" }
    function openLog(): string { root.openLog(); return "ok" }
    function copyLog(): string { root.copyLog(); return "ok" }
    function logPath(): string { return root.logPath }
    function status(): string {
      return JSON.stringify({
        host: root.host, connection: root.connection, name: root.deviceName, status: root.speakerStatus,
        source: root.source, volume: root.volume, muted: root.muted, state: root.nowPlaying.state,
        title: root.nowPlaying.title, artist: root.nowPlaying.artist,
        origin: root.origin, cliamp: root.cliampPlayer ? {
          bus: String(root.cliampPlayer.dbusName), state: root.cliampState, title: root.cliampTitle,
          artist: root.playback.artist, station: root.cliampStation, enabled: root.cliampEnabled
        } : null
      })
    }
  }

  Component.onCompleted: {
    log("info", "KEF Now started" + (manifest && manifest.version ? " (plugin " + manifest.version + ")" : ""))
    settingsFile.reload()
  }
  Component.onDestruction: { generation++; if (pollXhr) { try { pollXhr.abort() } catch (e) {} } }
}
