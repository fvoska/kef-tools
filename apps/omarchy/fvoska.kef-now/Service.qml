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
      cliamp: root.cliampEnabled, barCover: root.barCoverEnabled,
      musicAssistant: { url: root.massUrl, player: root.massPlayerId },
      roon: { enabled: root.roonEnabled, address: root.roonAddress, zone: root.roonZoneId }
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
    var mu = s.musicAssistant && typeof s.musicAssistant.url === "string" ? s.musicAssistant.url.trim().replace(/\/+$/, "") : ""
    massUrl = Model.isMassUrl(mu) ? mu : ""
    var r = s.roon && typeof s.roon === "object" ? s.roon : {}
    roonEnabled = r.enabled === true
    roonAddress = typeof r.address === "string" && Model.isRoonAddress(r.address) ? r.address.trim() : ""
    roonZoneId = typeof r.zone === "string" ? r.zone.slice(0, 200) : ""
    var mp = s.musicAssistant && typeof s.musicAssistant.player === "string" ? s.musicAssistant.player.slice(0, 200) : ""
    if (mp !== massPlayerId) { massPlayerId = mp; massCheck() }
    settingsLoaded = true
    if (h !== host) {
      log("info", "speaker " + (h || "(none)"))
      host = h
    }
  }

  onHostChanged: { restart(); massCheck() }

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
  readonly property bool muteHeldBySource: Model.muteHeldBySource(muted, nowPlaying, sender)
  readonly property bool isPhysicalInput: Model.isPhysicalInput(nowPlaying)
  readonly property bool playing: nowPlaying.state === "playing"
  readonly property var transport: (massConfigured || roonReady) && Model.sourceKind(source) === "network" && !(nowPlaying && nowPlaying.controls)
    ? { previous: true, next: true, playPause: true, hint: "" }
    : Model.transport(nowPlaying)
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

  // While Roon or Music Assistant feeds the speaker over AirPlay, the mute
  // goes to it: AirPlay carries the sender's mute, and it would re-assert its
  // own over the speaker's.
  function toggleMute() {
    if (muteHeldBySource) return
    var target = !muted
    var revert = function(ok) { if (!ok) muted = !target }
    if (sender === "roon" && roonZone) {
      log("info", (target ? "mute" : "unmute") + " -> Roon (" + roonZone.name + ")")
      muted = target
      roonSend({ cmd: "mute", zone: roonZone.id, muted: target }, function(ok, status) {
        if (!ok) log("error", "Roon mute failed: " + status)
        revert(ok)
      })
      return
    }
    if (sender === "mass" && massPlayer) {
      log("info", (target ? "mute" : "unmute") + " -> Music Assistant (" + massPlayer.name + ")")
      muted = target
      massRequest("players/cmd/volume_mute", { player_id: massPlayer.id, muted: target }, function(ok, json, status, text) {
        if (!ok) log("error", "Music Assistant mute failed: " + (status ? "HTTP " + status : "no answer") + " " + String(text || "").slice(0, 200))
        revert(ok)
      })
      return
    }
    muted = target
    write(Model.paths.mute, "value", Model.boolEnvelope(target), true, revert)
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
    if (t !== loggedTrack) { loggedTrack = t; log("info", "now playing: " + (t || "(nothing)")); massPollSoon.restart() }
  }
  onLastErrorChanged: if (lastError !== "") log("error", "shown in the card: " + lastError)

  // Each goes to cliamp while it feeds the speaker, else to the sender (Music
  // Assistant) while it plays to the speaker over AirPlay, else to the speaker.
  function playPause() {
    if (fromCliamp) { log("info", "play/pause -> cliamp"); if (cliampPlayer.canTogglePlaying) cliampPlayer.togglePlaying(); return }
    viaSender("play_pause", function() {
      var t = Model.transport(nowPlaying)
      log("info", "play/pause -> speaker (" + (t.playPause ? Model.playPauseCommand(nowPlaying) : "not available") + ")")
      if (t.playPause) write(Model.paths.playerControl, "activate", Model.control(Model.playPauseCommand(nowPlaying)), false)
    })
  }
  function next() {
    if (fromCliamp) { log("info", "next -> cliamp"); if (cliampPlayer.canGoNext) cliampPlayer.next(); return }
    viaSender("next", function() {
      var t = Model.transport(nowPlaying)
      log("info", "next -> speaker" + (t.next ? "" : " (not available)"))
      if (t.next) write(Model.paths.playerControl, "activate", Model.control("next"), false)
    })
  }
  function previous() {
    if (fromCliamp) { log("info", "previous -> cliamp"); if (cliampPlayer.canGoPrevious) cliampPlayer.previous(); return }
    viaSender("previous", function() {
      var t = Model.transport(nowPlaying)
      log("info", "previous -> speaker" + (t.previous ? "" : " (not available)"))
      if (t.previous) write(Model.paths.playerControl, "activate", Model.control("previous"), false)
    })
  }

  // ------------------------------------------------------------ secrets
  //
  // Tokens live in the desktop keyring: the Secret Service (gnome-keyring on
  // Omarchy), through libsecret's secret-tool, under service=kef-now and a
  // key per secret. A secret goes to secret-tool through the environment of
  // its own process, never on a command line (which other users can read in
  // ps). Nothing falls back to a plain file.

  // KEF_NOW_SECRET_SERVICE gives tests their own keyring entries.
  readonly property string secretService: Quickshell.env("KEF_NOW_SECRET_SERVICE") || "kef-now"

  Component {
    id: secretProcess
    Process {
      id: proc
      property var finish: null
      property int exitCode: -1
      property bool exited: false
      property bool outDone: false
      function settle() {
        if (!exited || !outDone || !finish) return
        var f = finish
        finish = null
        f(exitCode, String(out.text || ""))
        proc.destroy()
      }
      stdout: StdioCollector { id: out; waitForEnd: true; onStreamFinished: { proc.outDone = true; proc.settle() } }
      onExited: function(code) { proc.exitCode = code; proc.exited = true; proc.settle() }
    }
  }

  function secretRun(command, env, cb) {
    var p = secretProcess.createObject(root, { command: command, environment: env || {} })
    if (!p) { cb(-1, ""); return }
    p.finish = cb
    p.running = true
  }

  // cb(ok, value): ok is false when the keyring couldn't be asked; a missing
  // secret is ok with "".
  function secretGet(key, cb) {
    secretRun(["secret-tool", "lookup", "service", secretService, "key", key], {}, function(code, text) {
      // secret-tool lookup exits 1 both for "not found" and for errors.
      cb(code === 0 || code === 1, code === 0 ? text.trim().slice(0, 4096) : "")
    })
  }

  function secretSet(key, label, value, cb) {
    secretRun(["sh", "-c", "printf %s \"$KEF_NOW_SECRET\" | secret-tool store --label=\"$1\" service \"$3\" key \"$2\"",
               "kef-now", label, key, secretService], { KEF_NOW_SECRET: value }, function(code) { cb(code === 0) })
  }

  function secretClear(key, cb) {
    secretRun(["secret-tool", "clear", "service", secretService, "key", key], {}, function(code) { cb(code === 0) })
  }

  // ------------------------------------------------------------ Music Assistant
  //
  // The speaker can only `stop` AirPlay, and the sender never hears of it, so
  // it carries on showing "playing". With Music Assistant set up, transport on
  // AirPlay goes to MA's player for this speaker (matched by IP) instead, asked
  // for at the press: no polling. The token lives in its own file, readable
  // only by the user, so settings.json stays safe to share.

  property string massUrl: ""
  property string massToken: ""
  readonly property string massTokenPath: configDir + "/music-assistant.token"
  readonly property bool massConfigured: massUrl !== "" && massToken !== ""
  // "" (not set up) | checking | ok | noPlayer | chosenGone | auth | haToken | unreachable | keyring
  property string massStatus: ""
  property string massPlayerName: ""
  // The Music Assistant player transport goes to; "" = matched by IP.
  property string massPlayerId: ""
  // Music Assistant's players, for the choice in Settings: [{ id, name, state, matches }].
  property var massPlayers: []
  property int massGeneration: 0
  // The player massFind last found for this speaker ({ id, name, state, title }), or null.
  property var massPlayer: null

  // While the speaker plays a stream a sender could feed (AirPlay without
  // controls of its own), Music Assistant is asked what it plays: it has no
  // push channel the shell can open. Roon's zones arrive by themselves.
  readonly property bool massWatch: massConfigured && massStatus === "ok" && (nowPlaying.state === "playing" || nowPlaying.state === "paused")
    && Model.senderTakesTransport(source, nowPlaying, "playing")
  Timer { id: massPoll; interval: 5000; repeat: true; running: root.massWatch; onTriggered: root.massFind(function() {}) }
  Timer { id: massPollSoon; interval: 400; onTriggered: if (root.massWatch) root.massFind(function() {}) }
  // After a seek MA restarts the stream; asked at once, it may still report
  // the old position, and the bar would jump back until the next poll.
  Timer { id: massPollAfterSeek; interval: 2500; onTriggered: if (root.massWatch) root.massFind(function() {}) }

  onMassUrlChanged: massCheck()
  onMassTokenChanged: massCheck()

  // Before the keyring: the token sat in this 0600 file. Read once to move it
  // into the keyring, then deleted.
  FileView {
    id: legacyTokenFile
    // Only once the keyring has no token: a path makes FileView load by itself.
    path: root.legacyTokenWanted ? root.massTokenPath : ""
    printErrors: false
    blockLoading: false
    onLoaded: root.migrateMassToken(String(text() || "").trim().slice(0, 4096))
    onLoadFailed: root.migrateMassToken("")
  }

  Process { id: removeLegacyToken; command: ["rm", "-f", "--", root.massTokenPath] }

  property bool massTokenLoaded: false
  property bool legacyTokenWanted: false

  function loadMassToken() {
    secretGet("music-assistant-token", function(ok, value) {
      if (ok && value !== "") {
        massToken = value
        massTokenLoaded = true
        return
      }
      if (!ok) log("warn", "keyring lookup failed; is a Secret Service (gnome-keyring) running?")
      legacyTokenWanted = true
    })
  }

  function migrateMassToken(old) {
    if (old === "") { massTokenLoaded = true; return }
    secretSet("music-assistant-token", "KEF Now: Music Assistant token", old, function(ok) {
      massTokenLoaded = true
      if (!ok) { log("error", "could not move the Music Assistant token into the keyring; left it in " + massTokenPath); massToken = old; return }
      log("info", "moved the Music Assistant token from " + massTokenPath + " into the keyring")
      removeLegacyToken.running = true
      massToken = old
    })
  }

  function setMassUrl(next) {
    var u = String(next || "").trim().replace(/\/+$/, "")
    if (u !== "" && !Model.isMassUrl(u)) return false
    massUrl = u
    log("info", "Music Assistant: " + (u || "(none)"))
    saveSettings()
    return true
  }

  function setMassPlayer(id) {
    var next = String(id || "").slice(0, 200)
    if (next === massPlayerId) return
    massPlayerId = next
    log("info", "Music Assistant player: " + (next || "matched by IP"))
    saveSettings()
    massCheck()
  }

  function setMassToken(next) {
    var value = String(next || "").trim().slice(0, 4096)
    var done = function(ok) {
      if (!ok) {
        log("error", "could not " + (value ? "save" : "remove") + " the Music Assistant token in the keyring")
        massStatus = "keyring"
        return
      }
      log("info", "Music Assistant token " + (value ? "saved in" : "removed from") + " the keyring")
      massToken = value
    }
    if (value) secretSet("music-assistant-token", "KEF Now: Music Assistant token", value, done)
    else secretClear("music-assistant-token", done)
  }

  function massRequest(command, args, cb) {
    var xhr = new XMLHttpRequest()
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== XMLHttpRequest.DONE) return
      var text = String(xhr.responseText || "")
      if (text.length > 4 * 1024 * 1024) { cb(false, null, xhr.status, "response too large"); return }
      var json = null
      var parsed = text === ""
      try { if (text !== "") { json = JSON.parse(text); parsed = true } } catch (e) { json = null }
      // MA's clock, for massClock; NaN when the reply has no Date header.
      var serverMs = Date.parse(String(xhr.getResponseHeader("Date") || ""))
      cb(xhr.status >= 200 && xhr.status < 300 && parsed, json, xhr.status, text, serverMs)
    }
    xhr.open("POST", massUrl + "/api")
    xhr.timeout = 5000
    xhr.setRequestHeader("Content-Type", "application/json")
    xhr.setRequestHeader("Authorization", "Bearer " + massToken)
    xhr.send(JSON.stringify({ command: command, args: args || {} }))
  }

  // MA's player for this speaker, or null; keeps massStatus up to date.
  function massFind(cb) {
    var gen = ++massGeneration
    massRequest("players/all", {}, function(ok, json, status, text, serverMs) {
      // Every caller gets its answer; only the newest one sets the status line.
      var latest = gen === massGeneration
      if (!ok) {
        if (latest) {
          massStatus = status === 401 || status === 403
            ? (Model.isHomeAssistantToken(massToken) ? "haToken" : "auth") : "unreachable"
          massPlayerName = ""
          massPlayer = null
        }
        log("warn", "Music Assistant players/all failed: " + (status ? "HTTP " + status : "no answer") + " " + String(text || "").slice(0, 200))
        cb(null)
        return
      }
      var p = Model.massPickPlayer(json, host, massPlayerId)
      var finish = function() {
        if (latest && gen === massGeneration) {
          massPlayers = Model.massPlayerOptions(json, host)
          massStatus = p ? "ok" : (massPlayerId !== "" ? "chosenGone" : "noPlayer")
          massPlayerName = p ? p.name : ""
          massPlayer = Model.massClock(p, Date.now(), serverMs)
        }
        cb(p)
      }
      if (!p) { finish(); return }
      // Transport goes to the queue. After a pause, MA reports the AirPlay
      // player and its queue as idle (docs/api/senders.md M1).
      massRequest("player_queues/get_active_queue", { player_id: p.id }, function(qok, qjson) {
        var q = qok ? Model.massQueue(qjson) : null
        if (q) p = Object.assign({}, p, { queueId: q.id, state: q.state })
        finish()
      })
    })
  }

  function massCheck() {
    // Not massConfigured: this runs from onMassTokenChanged, before that binding updates.
    if (massUrl === "" || massToken === "") { massStatus = ""; massPlayerName = ""; massPlayers = []; massPlayer = null; return }
    if (host === "" && massPlayerId === "") { massStatus = "noPlayer"; return }
    massStatus = "checking"
    massFind(function(p) { log("info", "Music Assistant check: " + (p ? p.name + " (" + p.state + ")" : massStatus)) })
  }

  // Who feeds the speaker: "roon" | "mass" | "" (neither, or unknown). Worked
  // out while it plays, then held through a pause or stop (Model.nowPlayingSender).
  property string heldSender: ""
  readonly property string roonZoneStateNow: roonZone ? Model.roonZoneState(roonZone) : ""
  readonly property string sender: Model.nowPlayingSender(source, nowPlaying,
    roonZone ? { state: roonZoneStateNow, title: roonZone.title } : null,
    massConfigured ? massPlayer : null, heldSender)
  onSenderChanged: { log("info", "sender: " + (sender || "(none)")); holdSender() }
  readonly property bool speakerPlaying: nowPlaying.state === "playing"
  onSpeakerPlayingChanged: holdSender()
  function holdSender() { if (speakerPlaying) heldSender = sender }

  // What the sender plays or last played, shown while the speaker has no real
  // metadata of its own (MA's AirPlay stream ends on pause, and on resume
  // sends only "cliairplay"), else null.
  readonly property var senderTrackAny: sender !== "" ? Model.senderTrack(sender, roonZone, massPlayer) : null
  readonly property var senderTrack: Model.placeholderMetadata(nowPlaying) ? senderTrackAny : null
  // The progress bar and seeking follow the sender while its track is the
  // speaker's (or the speaker has only a placeholder).
  readonly property bool senderTiming: Model.senderTimes(nowPlaying, senderTrackAny)
  readonly property bool senderSeekable: senderTiming && Model.senderCanSeek(sender, roonZone, massPlayer)
  function senderPositionMs(nowMs) {
    return Model.senderPositionMs(sender, roonZone ? { state: roonZoneStateNow, position: roonPositionSec } : null,
      roonPositionAt, massPlayer, nowMs || Date.now())
  }

  // `command`: play_pause | next | previous. Goes to the sender feeding the
  // speaker (see `sender`), not to any that merely has something paused: a
  // paused Roon zone would start playing on `next` while MA plays, and after
  // MA pauses (its player then says idle) play would wake Roon instead.
  // `fallback` runs when no sender has the speaker, or it can't be reached.
  function viaSender(command, fallback) {
    if (!Model.senderTakesTransport(source, nowPlaying, "playing")) { fallback(); return }
    if (!massConfigured) { route(); return }
    // Fresh MA state first: `sender` follows massPlayer, which massFind sets.
    massFind(function() { route() })
    function route() {
      var to = root.sender
      root.log("info", command + ": Roon " + (root.roonZone ? root.roonZone.state : "-") + ", Music Assistant "
        + (root.massPlayer ? root.massPlayer.state : (root.massConfigured ? root.massStatus : "-")) + " -> " + (to || "speaker"))
      if (to === "roon" && root.roonZone) root.viaRoon(command, root.roonZone, fallback)
      else if (to === "mass" && root.massPlayer) root.viaMass(command, root.massPlayer, fallback)
      else fallback()
    }
  }

  function viaRoon(command, zone, fallback) {
    log("info", command + " -> Roon (" + zone.name + ", " + zone.state + ")")
    roonSend({ cmd: "control", zone: zone.id, control: Model.roonControl(command) }, function(ok, status) {
      if (ok) { log("info", "  -> " + status); return }
      log("error", "Roon " + command + " failed: " + status)
      fallback()
    })
  }

  // Commands go to the player's active queue when it has one (an idle queue
  // resumes on play_pause, docs/api/senders.md M6), else to the player.
  function viaMass(command, p, fallback) {
    var viaQueue = !!p.queueId
    log("info", command + " -> Music Assistant (" + p.name + ", " + p.state + ", " + (viaQueue ? "queue" : "player") + ")")
    massRequest(viaQueue ? "player_queues/" + command : "players/cmd/" + command,
                viaQueue ? { queue_id: p.queueId } : { player_id: p.id }, function(ok, json, status, text) {
      if (ok) { log("info", "  -> " + (status ? "HTTP " + status : "ok")); return }
      log("error", "Music Assistant " + command + " failed: " + (status ? "HTTP " + status : "no answer") + " " + String(text || "").slice(0, 200))
      fallback()
    })
  }

  // ------------------------------------------------------------ Roon
  //
  // Roon's API is a websocket, which the shell can't open, so bin/kef-now-roon
  // (Python, standard library only) talks to the Core and to us in JSON lines.
  // It runs while Roon is switched on. Its pairing token stays in the keyring;
  // it never passes through here.

  property bool roonEnabled: false
  property string roonAddress: ""   // "" = discovery
  property string roonZoneId: ""    // "" = the zone named like the speaker
  // off | starting | searching | connecting | awaiting | connected | disconnected | failed
  property string roonStatus: "off"
  property string roonDetail: ""
  property string roonCoreName: ""
  property var roonZones: []
  readonly property bool roonReady: roonStatus === "connected"
  readonly property var roonZone: roonReady ? Model.roonPickZone(roonZones, deviceName, roonZoneId) : null
  // The zone's position, kept apart from roonZones: seek events come every
  // second while it plays and shouldn't rebuild the zone list.
  property int roonPositionSec: 0
  property double roonPositionAt: 0
  onRoonZoneChanged: roonTakePosition()
  function roonTakePosition() {
    roonPositionSec = roonZone && typeof roonZone.position === "number" ? roonZone.position : 0
    roonPositionAt = Date.now()
  }
  readonly property bool roonWanted: roonEnabled && settingsLoaded
  readonly property string roonHelper: decodeURIComponent(String(Qt.resolvedUrl("bin/kef-now-roon")).replace(/^file:\/\//, ""))
  property int roonNextId: 1
  property var roonPending: ({})

  onRoonWantedChanged: roonApply()
  onRoonAddressChanged: if (roonProc.running) { roonProc.running = false; roonRestart.restart() }

  function roonApply() {
    if (roonWanted && !roonProc.running) { roonStatus = "starting"; roonProc.running = true }
    else if (!roonWanted) { roonRestart.stop(); roonProc.running = false; roonStatus = "off"; roonZones = []; roonCoreName = "" }
  }

  Timer { id: roonRestart; interval: 3000; onTriggered: root.roonApply() }

  Process {
    id: roonProc
    command: root.roonAddress !== "" ? ["python3", "-I", root.roonHelper, "--address", root.roonAddress] : ["python3", "-I", root.roonHelper]
    stdinEnabled: true
    stdout: SplitParser { onRead: function(line) { root.roonEvent(line) } }
    stderr: SplitParser { onRead: function(line) { root.log("warn", "roon helper: " + String(line).slice(0, 300)) } }
    onExited: function(code) {
      root.roonZones = []
      if (!root.roonWanted) { root.roonStatus = "off"; return }
      root.roonStatus = "failed"
      root.roonDetail = "helper exited (" + code + ")"
      root.log("warn", "Roon helper exited (" + code + "); restarting")
      roonRestart.restart()
    }
  }

  function roonEvent(line) {
    var e = null
    try { e = JSON.parse(String(line).slice(0, 2 * 1024 * 1024)) } catch (err) { return }
    if (!e || typeof e.event !== "string") return
    switch (e.event) {
    case "searching": roonStatus = "searching"; break
    case "connecting": roonStatus = "connecting"; roonDetail = String(e.host || "").slice(0, 120); break
    case "awaitingApproval":
      roonStatus = "awaiting"; roonCoreName = String(e.core || "").slice(0, 120)
      log("info", "Roon: waiting for approval in Roon on " + roonCoreName)
      break
    case "registered":
      roonStatus = "connected"; roonCoreName = String((e.core && e.core.name) || "").slice(0, 120)
      log("info", "Roon: connected to " + roonCoreName)
      break
    case "zones": roonZones = Array.isArray(e.zones) ? e.zones.slice(0, 100) : []; roonTakePosition(); break
    case "seek":
      if (roonZone && e.zone === roonZone.id && typeof e.seconds === "number") { roonPositionSec = e.seconds; roonPositionAt = Date.now() }
      break
    case "disconnected":
      roonStatus = "disconnected"; roonDetail = String(e.reason || "").slice(0, 300); roonZones = []
      log("warn", "Roon: disconnected: " + roonDetail)
      break
    case "result": {
      var cb = roonPending[e.id]
      if (cb) { var next = Object.assign({}, roonPending); delete next[e.id]; roonPending = next; cb(!!e.ok, String(e.status || "")) }
      break
    }
    case "log": log(e.level === "error" || e.level === "warn" ? e.level : "info", "roon helper: " + String(e.message || "").slice(0, 500)); break
    }
  }

  function roonSend(cmd, cb) {
    if (!roonProc.running) { cb(false, "helper not running"); return }
    var id = roonNextId++
    var next = Object.assign({}, roonPending)
    next[id] = cb
    roonPending = next
    cmd.id = id
    roonProc.write(JSON.stringify(cmd) + "\n")
    // A command the helper never answers mustn't hang its fallback forever.
    roonTimeout.createObject(root, { requestId: id })
  }

  Component {
    id: roonTimeout
    Timer {
      property int requestId: 0
      interval: 4000
      running: true
      onTriggered: {
        var cb = root.roonPending[requestId]
        if (cb) { var next = Object.assign({}, root.roonPending); delete next[requestId]; root.roonPending = next; cb(false, "no answer") }
        destroy()
      }
    }
  }

  function setRoonEnabled(on) {
    roonEnabled = !!on
    log("info", "Roon " + (roonEnabled ? "on" : "off"))
    saveSettings()
  }

  function setRoonAddress(a) {
    var v = String(a || "").trim()
    if (v !== "" && !Model.isRoonAddress(v)) return false
    roonAddress = v
    log("info", "Roon Core: " + (v || "discovery"))
    saveSettings()
    return true
  }

  function setRoonZone(id) {
    roonZoneId = String(id || "").slice(0, 200)
    log("info", "Roon zone: " + (roonZoneId || "named like the speaker"))
    saveSettings()
  }

  // Only cliamp can seek; the speaker API has none.
  function seekTo(ms) {
    if (!playback.canSeek) return
    var target = Math.max(0, Math.min(ms, playback.durationMs))
    if (fromCliamp) { cliampPlayer.position = target / 1000; return }
    var seconds = Math.round(target / 1000)
    if (sender === "roon" && roonZone) {
      log("info", "seek " + seconds + " s -> Roon (" + roonZone.name + ")")
      roonPositionSec = seconds; roonPositionAt = Date.now()   // the bar doesn't snap back meanwhile
      roonSend({ cmd: "seek", zone: roonZone.id, seconds: seconds }, function(ok, status) {
        if (!ok) log("error", "Roon seek failed: " + status)
      })
    } else if (sender === "mass" && massPlayer) {
      log("info", "seek " + seconds + " s -> Music Assistant (" + massPlayer.name + ")")
      massPlayer = Object.assign({}, massPlayer, { elapsedMs: target, elapsedAt: Date.now() })
      massRequest("players/cmd/seek", { player_id: massPlayer.id, position: seconds }, function(ok, json, status, text) {
        if (!ok) log("error", "Music Assistant seek failed: " + (status ? "HTTP " + status : "no answer") + " " + String(text || "").slice(0, 200))
        massPollAfterSeek.restart()
      })
    }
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
  } : senderTrack ? {
    origin: "kef",
    fromSender: true,
    title: senderTrack.title,
    artist: senderTrack.artist,
    album: senderTrack.album,
    coverUrl: senderTrack.coverUrl,
    durationMs: senderTiming ? senderTrackAny.durationMs : 0,
    positionFromSender: senderTiming,
    playing: playing,
    transport: transport,
    canSeek: senderSeekable
  } : {
    origin: "kef",
    title: nowPlaying.title,
    artist: nowPlaying.artist,
    album: nowPlaying.album,
    coverUrl: nowPlaying.coverUrl,
    durationMs: senderTiming ? senderTrackAny.durationMs : nowPlaying.durationMs,
    positionFromSender: senderTiming,
    playing: playing,
    transport: transport,
    canSeek: senderSeekable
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
      if (isNaN(n) || !root.playback.canSeek) return "unavailable"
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
        roon: root.roonEnabled ? { status: root.roonStatus, core: root.roonCoreName, zone: root.roonZone ? root.roonZone.name : "",
          state: root.roonZone ? root.roonZone.state : "", title: root.roonZone ? root.roonZone.title : "" } : null,
        musicAssistant: root.massConfigured ? { url: root.massUrl, status: root.massStatus, player: root.massPlayerName,
          state: root.massPlayer ? root.massPlayer.state : "", title: root.massPlayer ? root.massPlayer.title : "" } : null,
        source: root.source, sender: root.sender, volume: root.volume, muted: root.muted, state: root.nowPlaying.state,
        title: root.nowPlaying.title, artist: root.nowPlaying.artist,
        positionMs: root.playback.positionFromSender ? root.senderPositionMs(Date.now()) : root.playTimeMs,
        durationMs: root.playback.durationMs, canSeek: root.playback.canSeek,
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
    loadMassToken()
  }
  Component.onDestruction: { generation++; if (pollXhr) { try { pollXhr.abort() } catch (e) {} } }
}
