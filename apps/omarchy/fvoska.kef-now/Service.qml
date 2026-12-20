import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import qs.Commons
import "Model.js" as Model
import "build/kef-core.js" as K

// One connection to the speaker for the whole shell, shared by the bar widget
// on every monitor and by the IPC the volume hotkeys call.
//
// All state and every rule live in the core (core/, bundled into
// build/kef-core.js): events go in through dispatch(), views come out. This
// file only gives the core its ports (HTTP, processes, files, MPRIS, the Roon
// helper, the OSD), turns what QML sees (files, MPRIS, the helper's output,
// IPC calls) into events, and gives the views to Panel.qml.
//
// Network: plain HTTP to the speaker's address on the LAN (and to Music
// Assistant when set up), nothing else.
Item {
  id: root

  property var shell: null
  property var manifest: null

  readonly property var core: K.KefCore
  readonly property var ev: K.KefCore.E
  property var store: null

  // ------------------------------------------------------------ paths

  readonly property string homeDir: Quickshell.env("HOME")
  readonly property string configDir: (Quickshell.env("XDG_CONFIG_HOME") || (homeDir + "/.config")) + "/kef-now"
  readonly property string stateDir: (Quickshell.env("XDG_STATE_HOME") || (homeDir + "/.local/state")) + "/kef-now"
  // The core adds kef-now/covers.
  readonly property string cacheDir: Quickshell.env("XDG_CACHE_HOME") || (homeDir + "/.cache")
  readonly property string logPath: stateDir + "/kef-now.log"
  readonly property string roonHelper: decodeURIComponent(String(Qt.resolvedUrl("bin/kef-now-roon")).replace(/^file:\/\//, ""))
  // KEF_NOW_SECRET_SERVICE gives tests their own keyring entries.
  readonly property string secretService: Quickshell.env("KEF_NOW_SECRET_SERVICE") || "kef-now"
  readonly property var paths: ({ config: configDir, state: stateDir, cache: cacheDir, roonHelper: roonHelper, logPath: logPath })

  // ------------------------------------------------------------ views

  // Set from the store's views$; a view that did not change keeps its object.
  property var barViewNow: core.selectors.barView(core.initialState())
  property var cardViewNow: core.selectors.cardView(core.initialState())
  property var settingsViewNow: core.selectors.settingsView(core.initialState(), paths)
  readonly property var barView: barViewNow
  readonly property var cardView: cardViewNow
  readonly property var settingsView: settingsViewNow

  function dispatch(event) {
    if (store) store.dispatch(event)
  }

  function logLine(level, text) {
    dispatch({ type: ev.LOG_LINE, level: level, text: String(text) })
  }

  // ------------------------------------------------------------ timers

  // The core's timers (RxJS calls setTimeout & co., which the shell lacks).
  Component {
    id: timerComponent
    Timer {
      property var fn: null
      onTriggered: {
        var f = fn
        if (!repeat) destroy()
        if (f) f()
      }
    }
  }

  readonly property var timerHost: ({
    start: function (fn, ms, repeat) {
      var t = timerComponent.createObject(root, { interval: Math.max(0, ms | 0), repeat: !!repeat, fn: fn })
      t.start()
      return t
    },
    stop: function (t) { try { t.stop(); t.destroy() } catch (e) {} }
  })

  // ------------------------------------------------------------ ports

  readonly property int speakerReplyLimit: 512 * 1024
  readonly property int otherReplyLimit: 4 * 1024 * 1024

  // Emits once, always later than the call.
  function later(value) {
    return new core.Rx.Observable(function (sub) {
      var tick = core.Rx.asyncScheduler.schedule(function () { sub.next(value); sub.complete() })
      return function () { tick.unsubscribe() }
    })
  }

  function httpReply(xhr, limit) {
    var text = String(xhr.responseText || "")
    var status = xhr.status || 0
    var dateMs = Date.parse(String(xhr.getResponseHeader("Date") || ""))
    if (text.length > limit) return { ok: false, status: status, json: null, text: "response too large", dateMs: dateMs }
    var json = null
    var parsed = text === ""
    try { if (text !== "") { json = JSON.parse(text); parsed = true } } catch (e) { json = null }
    // Some writes (player:player/control) answer 200 with the body `null`: still a success.
    return { ok: status >= 200 && status < 300 && parsed, status: status, json: json, text: text, dateMs: dateMs }
  }

  // { method, url, headers, body, timeoutMs } → one { ok, status, json, text, dateMs }.
  // Unsubscribing aborts the request.
  function httpPort(req) {
    return new core.Rx.Observable(function (sub) {
      var host = store ? store.getState().settings.host : ""
      var limit = host !== "" && String(req.url).indexOf("http://" + host + ":80/") === 0 ? speakerReplyLimit : otherReplyLimit
      var done = false
      var calling = true
      var early = null
      var tick = null
      var xhr = new XMLHttpRequest()
      function deliver(res) {
        done = true
        if (calling) { early = res; return }
        sub.next(res)
        sub.complete()
      }
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== XMLHttpRequest.DONE || done) return
        deliver(httpReply(xhr, limit))
      }
      try {
        xhr.open(req.method || "GET", req.url)
        var headers = req.headers || {}
        for (var k in headers) xhr.setRequestHeader(k, headers[k])
        xhr.timeout = req.timeoutMs || 15000
        if (req.body !== undefined && req.body !== null) xhr.send(req.body)
        else xhr.send()
      } catch (e) {
        if (!done) deliver({ ok: false, status: 0, json: null, text: String(e), dateMs: NaN })
      }
      calling = false
      if (early) tick = later(early).subscribe(sub)
      return function () {
        if (tick) tick.unsubscribe()
        if (!done) { done = true; try { xhr.abort() } catch (e) {} }
      }
    })
  }

  // A command: collects stdout; env is added to the shell's environment;
  // stdin (a string) is written, then closed. Killed when unsubscribed.
  Component {
    id: runComponent
    Process {
      id: proc
      property var finish: null
      property var stdinText: null
      property int exitCode: -1
      property bool began: false
      property bool exited: false
      property bool outDone: false
      function end(code, text) {
        var f = finish
        finish = null
        if (f) f(code, text)
        proc.destroy()
      }
      function settle() { if (exited && outDone) end(exitCode, String(out.text || "")) }
      function cancel() {
        finish = null
        if (running) running = false
        else if (!began || exited) proc.destroy()
      }
      stdout: StdioCollector { id: out; waitForEnd: true; onStreamFinished: { proc.outDone = true; proc.settle() } }
      onStarted: {
        began = true
        if (stdinText !== null) { write(stdinText); stdinEnabled = false }
      }
      onExited: function (code) { proc.exitCode = code; proc.exited = true; proc.settle() }
      // A command that fails to start never starts nor exits.
      onRunningChanged: if (!running && !began) end(-1, "")
    }
  }

  function runPort(argv, opts) {
    var o = opts || {}
    return new core.Rx.Observable(function (sub) {
      var hasStdin = typeof o.stdin === "string"
      var p = runComponent.createObject(root, {
        command: argv, environment: o.env || {}, stdinEnabled: hasStdin, stdinText: hasStdin ? o.stdin : null
      })
      if (!p) return later({ code: -1, stdout: "" }).subscribe(sub)
      var finished = false
      p.finish = function (code, text) {
        finished = true
        sub.next({ code: code, stdout: text })
        sub.complete()
      }
      p.running = true
      return function () { if (!finished) p.cancel() }
    })
  }

  // Waiting saves, per file: FileView answers them in order.
  property var waitingSaves: ({ settings: [], log: [] })

  function saveText(file, key, dir, text) {
    return runPort(["mkdir", "-p", dir], {}).pipe(core.Rx.mergeMap(function () {
      return new core.Rx.Observable(function (sub) {
        var queue = waitingSaves[key]
        queue.push(sub)
        file.setText(text)
        return function () { var i = queue.indexOf(sub); if (i >= 0) queue.splice(i, 1) }
      })
    }))
  }

  function saveAnswered(key, ok) {
    var sub = waitingSaves[key].shift()
    if (sub) { sub.next(ok); sub.complete() }
  }

  property var cliampCommands: ({
    togglePlaying: function (p) { if (p.canTogglePlaying) p.togglePlaying() },
    next: function (p) { if (p.canGoNext) p.next() },
    previous: function (p) { if (p.canGoPrevious) p.previous() },
    setPosition: function (p, seconds) { p.position = seconds }
  })

  function makePorts() {
    return {
      now: function () { return Date.now() },
      http: httpPort,
      run: runPort,
      saveSettings: function (text) { return saveText(settingsFile, "settings", configDir, text) },
      saveLog: function (text) { return saveText(logFile, "log", stateDir, text) },
      roon: {
        start: function (argv) { roonProc.command = argv; roonProc.running = true },
        stop: function () { roonProc.running = false },
        write: function (line) { if (roonProc.running) roonProc.write(line) }
      },
      cliamp: {
        command: function (name, arg) {
          var p = root.cliampPlayer
          var f = cliampCommands[name]
          if (p && f) f(p, arg)
        }
      },
      osd: function (payload) { Quickshell.execDetached(["omarchy-shell", "-q", "osd", "show", JSON.stringify(payload)]) },
      launch: function (argv) { Quickshell.execDetached(argv) },
      warn: function (text) { console.warn(text) },
      paths: paths,
      secretService: secretService
    }
  }

  // ------------------------------------------------------------ files

  // Paths are set once the store runs: a FileView with a path loads by itself.
  property bool started: false

  // ~/.config/kef-now/settings.json, hand-editable: a change on disk is read again.
  FileView {
    id: settingsFile
    path: root.started ? root.configDir + "/settings.json" : ""
    watchChanges: true
    atomicWrites: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.dispatch({ type: root.ev.SETTINGS_READ, text: text() })
    onLoadFailed: root.dispatch({ type: root.ev.SETTINGS_MISSING })
    onSaved: root.saveAnswered("settings", true)
    onSaveFailed: root.saveAnswered("settings", false)
  }

  // ~/.local/state/kef-now/kef-now.log: the core keeps the newest lines and
  // writes them; the file of the last run is read once.
  property bool logRead: false
  function logLoaded(text) {
    if (logRead) return
    logRead = true
    dispatch({ type: ev.LOG_LOADED, text: text })
  }

  FileView {
    id: logFile
    path: root.started ? root.logPath : ""
    atomicWrites: true
    printErrors: false
    blockLoading: false
    onLoaded: root.logLoaded(String(text() || ""))
    onLoadFailed: root.logLoaded("")
    onSaved: root.saveAnswered("log", true)
    onSaveFailed: root.saveAnswered("log", false)
  }

  // ------------------------------------------------------------ Roon

  // bin/kef-now-roon: the core starts and stops it; its lines go in as events.
  Process {
    id: roonProc
    stdinEnabled: true
    stdout: SplitParser {
      onRead: function (line) {
        var e = null
        try { e = JSON.parse(String(line).slice(0, 2 * 1024 * 1024)) } catch (err) { return }
        root.dispatch({ type: root.ev.ROON_LINE, event: e, at: Date.now() })
      }
    }
    stderr: SplitParser { onRead: function (line) { root.logLine("warn", "roon helper: " + String(line).slice(0, 300)) } }
    onExited: function (code) { root.dispatch({ type: root.ev.ROON_EXITED, code: code }) }
  }

  // ------------------------------------------------------------ cliamp

  // cliamp, the terminal music player, publishes MPRIS. With more than one
  // running, a playing one wins, then a paused one.
  readonly property var mprisPlayers: Mpris.players ? Mpris.players.values : []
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

  readonly property var cliampSnapshot: {
    var p = cliampPlayer
    if (!p) return { present: false }
    return {
      present: true,
      bus: String(p.dbusName || "").slice(0, 300),
      state: p.playbackState === MprisPlaybackState.Playing ? "playing"
        : (p.playbackState === MprisPlaybackState.Paused ? "paused" : "stopped"),
      title: String(p.trackTitle || "").slice(0, 300),
      artist: String(p.trackArtist || "").slice(0, 300),
      album: String(p.trackAlbum || "").slice(0, 300),
      artUrl: Model.safeArtUrl(p.trackArtUrl),
      lengthMs: p.lengthSupported ? Math.max(0, Math.round(p.length * 1000)) : 0,
      canPrevious: !!p.canGoPrevious,
      canNext: !!p.canGoNext,
      canToggle: !!p.canTogglePlaying,
      canSeek: !!p.canSeek && !!p.lengthSupported,
      positionSupported: !!p.positionSupported
    }
  }

  property string sentSnapshot: ""
  onCliampSnapshotChanged: sendCliampSnapshot()
  function sendCliampSnapshot() {
    if (!store) return
    var json = JSON.stringify(cliampSnapshot)
    if (json === sentSnapshot) return
    sentSnapshot = json
    dispatch({ type: ev.CLIAMP_CHANGED, snapshot: cliampSnapshot })
  }

  // MPRIS position is not pushed: reading it here asks for it.
  function cliampPositionMs() {
    var p = cliampPlayer
    if (!p || !p.positionSupported) return 0
    return Math.max(0, Math.round(p.position * 1000))
  }

  // ------------------------------------------------------------ IPC

  // Called by bin/kef-now and Hyprland bindings: `omarchy-shell kef-now volumeUp`.
  // Each answers from the state as it is now, before anything is dispatched.
  // A key the speaker cannot take answers "unavailable" and does nothing, so
  // the caller can hand it to the system volume instead.
  function can(what) { return !!store && core.selectors.ipc(store.getState())[what] }

  function mediaKey(name, type) {
    if (!can("ownsMediaKeys")) { logLine("info", "media key " + name + ": not the speaker's, handed to Omarchy"); return "unavailable" }
    dispatch({ type: type })
    return "ok"
  }

  ShellIpc {
    target: "kef-now"
    function volumeUp(): string {
      if (!root.can("canStepVolume")) return "unavailable"
      root.dispatch({ type: root.ev.UI_VOLUME_STEP, direction: "up" }); return "ok"
    }
    function volumeDown(): string {
      if (!root.can("canStepVolume")) return "unavailable"
      root.dispatch({ type: root.ev.UI_VOLUME_STEP, direction: "down" }); return "ok"
    }
    function mute(): string {
      if (!root.can("canMute")) return "unavailable"
      root.dispatch({ type: root.ev.UI_MUTE_TOGGLE, osd: true }); return "ok"
    }
    // "unavailable" hands the media key on to Omarchy's media service (bin/kef-now).
    function playPause(): string { return root.mediaKey("playPause", root.ev.UI_PLAY_PAUSE) }
    function next(): string { return root.mediaKey("next", root.ev.UI_NEXT) }
    function previous(): string { return root.mediaKey("previous", root.ev.UI_PREVIOUS) }
    function power(): string {
      if (!root.can("canPower")) return "unavailable"
      root.dispatch({ type: root.ev.UI_POWER }); return "ok"
    }
    function setVolume(value: string): string {
      var n = parseInt(value, 10)
      if (isNaN(n) || !root.can("canSetVolume")) return "unavailable"
      root.dispatch({ type: root.ev.UI_VOLUME_SET, value: n }); return "ok"
    }
    // Seconds from the start of the track.
    function seek(seconds: string): string {
      var n = parseFloat(seconds)
      if (isNaN(n) || !root.can("canSeek")) return "unavailable"
      root.dispatch({ type: root.ev.UI_SEEK, ms: Math.round(n * 1000) }); return "ok"
    }
    function reload(): string { settingsFile.reload(); return "ok" }
    function openLog(): string { root.dispatch({ type: root.ev.UI_OPEN_LOG }); return "ok" }
    function copyLog(): string { root.dispatch({ type: root.ev.UI_COPY_LOG }); return "ok" }
    function logPath(): string { return root.logPath }
    function status(): string {
      if (!root.store) return "{}"
      return JSON.stringify(root.core.selectors.statusView(root.store.getState(), Date.now()))
    }
  }

  // ------------------------------------------------------------ compat
  //
  // What Panel.qml still reads and calls. Each property is one view field
  // (a few still read the state), each function one dispatch.

  property var coreState: core.initialState()                                             // compat: removed in Task 12
  readonly property bool connected: cardView.live                                         // compat: removed in Task 12
  readonly property bool standby: cardView.standby                                        // compat: removed in Task 12
  readonly property bool ready: cardView.ready                                            // compat: removed in Task 12
  readonly property bool settingsLoaded: settingsView.loaded                              // compat: removed in Task 12
  readonly property string host: settingsView.host                                        // compat: removed in Task 12
  readonly property string deviceName: cardView.name                                      // compat: removed in Task 12
  readonly property string ledColor: cardView.ledColor                                    // compat: removed in Task 12
  readonly property string lastError: cardView.lastError                                  // compat: removed in Task 12
  readonly property var playback: Object.assign({ coverUrl: cardView.coverFile }, cardView.playback) // compat: removed in Task 12
  readonly property bool fromCliamp: cardView.playback.origin === "cliamp"                // compat: removed in Task 12
  readonly property int volume: cardView.volume                                           // compat: removed in Task 12
  readonly property int maxVolume: cardView.maxVolume                                     // compat: removed in Task 12
  readonly property bool muted: cardView.muted                                            // compat: removed in Task 12
  readonly property bool muteHeldBySource: cardView.muteHeld                              // compat: removed in Task 12
  readonly property var limitRange: cardView.limitRange                                   // compat: removed in Task 12
  readonly property bool limitsActive: cardView.limitsActive                              // compat: removed in Task 12
  readonly property var availableSources: cardView.sources.map(function (s) { return s.raw }) // compat: removed in Task 12
  readonly property int limitMin: settingsView.limits.min                                 // compat: removed in Task 12
  readonly property int limitMax: settingsView.limits.max                                 // compat: removed in Task 12
  readonly property int volumeStep: settingsView.volumeStep                               // compat: removed in Task 12
  readonly property bool cliampEnabled: settingsView.cliamp                               // compat: removed in Task 12
  readonly property bool barCoverEnabled: settingsView.barCover                           // compat: removed in Task 12
  readonly property bool roonEnabled: settingsView.roon.enabled                           // compat: removed in Task 12
  readonly property string roonAddress: settingsView.roon.address                         // compat: removed in Task 12
  readonly property string roonZoneId: settingsView.roon.zone                             // compat: removed in Task 12
  readonly property string roonStatus: settingsView.roon.status                           // compat: removed in Task 12
  readonly property string roonDetail: settingsView.roon.detail                           // compat: removed in Task 12
  readonly property string roonCoreName: settingsView.roon.core                           // compat: removed in Task 12
  readonly property bool roonReady: settingsView.roon.ready                               // compat: removed in Task 12
  readonly property var roonZones: settingsView.roon.zones                                // compat: removed in Task 12
  readonly property string massUrl: settingsView.mass.url                                 // compat: removed in Task 12
  // Only whether a token is set; never the token.
  readonly property string massToken: settingsView.mass.tokenSet ? "set" : ""             // compat: removed in Task 12
  readonly property string massStatus: settingsView.mass.status                           // compat: removed in Task 12
  readonly property string massPlayerName: settingsView.mass.playerName                   // compat: removed in Task 12
  readonly property string massPlayerId: settingsView.mass.player                         // compat: removed in Task 12
  readonly property var massPlayers: settingsView.mass.players                            // compat: removed in Task 12
  readonly property var roonZone: core.selectors.roonZone(coreState)                      // compat: removed in Task 12
  readonly property var nowPlaying: coreState.speaker.nowPlaying                          // compat: removed in Task 12
  readonly property string connection: coreState.speaker.connection                      // compat: removed in Task 12
  readonly property string source: coreState.speaker.source                               // compat: removed in Task 12
  readonly property string networkMedium: coreState.speaker.medium                        // compat: removed in Task 12
  readonly property bool switchingSource: coreState.speaker.switchingSource               // compat: removed in Task 12
  readonly property int playTimeMs: coreState.speaker.playTime.ms                         // compat: removed in Task 12
  readonly property double playTimeAt: coreState.speaker.playTime.at                      // compat: removed in Task 12
  readonly property bool playing: core.selectors.playing(coreState)                       // compat: removed in Task 12
  readonly property bool isPhysicalInput: core.selectors.isPhysicalInput(coreState)       // compat: removed in Task 12
  readonly property string sender: core.selectors.sender(coreState)                       // compat: removed in Task 12
  readonly property string cliampStation: coreState.cliamp.station                        // compat: removed in Task 12

  function patch(p) { dispatch({ type: ev.UI_SETTINGS_CHANGED, patch: p }) }                // compat: removed in Task 12
  function log(level, msg) { logLine(level, msg) }                                         // compat: removed in Task 12
  function toggleMute() { dispatch({ type: ev.UI_MUTE_TOGGLE, osd: false }) }               // compat: removed in Task 12
  function stepVolume(direction) { dispatch({ type: ev.UI_VOLUME_STEP, direction: direction }) } // compat: removed in Task 12
  function setVolume(value) { dispatch({ type: ev.UI_VOLUME_SET, value: value }) }          // compat: removed in Task 12
  function playPause() { dispatch({ type: ev.UI_PLAY_PAUSE }) }                             // compat: removed in Task 12
  function next() { dispatch({ type: ev.UI_NEXT }) }                                        // compat: removed in Task 12
  function previous() { dispatch({ type: ev.UI_PREVIOUS }) }                                // compat: removed in Task 12
  function seekTo(ms) { dispatch({ type: ev.UI_SEEK, ms: ms }) }                            // compat: removed in Task 12
  function togglePower() { dispatch({ type: ev.UI_POWER }) }                                // compat: removed in Task 12
  function selectSource(raw) { dispatch({ type: ev.UI_SOURCE_SELECT, raw: raw }) }          // compat: removed in Task 12
  function setVolumeStep(step) { patch({ volumeStep: step }) }                             // compat: removed in Task 12
  function setLimits(minValue, maxValue) { patch({ limitMin: minValue, limitMax: maxValue }) } // compat: removed in Task 12
  function setCliampEnabled(on) { patch({ cliamp: !!on }) }                                // compat: removed in Task 12
  function setBarCoverEnabled(on) { patch({ barCover: !!on }) }                            // compat: removed in Task 12
  function setRoonEnabled(on) { patch({ roon: { enabled: !!on } }) }                       // compat: removed in Task 12
  function setRoonZone(id) { patch({ roon: { zone: String(id || "") } }) }                 // compat: removed in Task 12
  function setMassPlayer(id) { patch({ mass: { player: String(id || "") } }) }             // compat: removed in Task 12
  function setMassToken(token) { dispatch({ type: ev.UI_MASS_TOKEN_SET, token: String(token || "") }) } // compat: removed in Task 12
  function massCheck() { dispatch({ type: ev.UI_MASS_CHECK }) }                             // compat: removed in Task 12
  function openLog() { dispatch({ type: ev.UI_OPEN_LOG }) }                                 // compat: removed in Task 12
  function copyLog() { dispatch({ type: ev.UI_COPY_LOG }) }                                 // compat: removed in Task 12
  function pokeCliampPosition() { if (fromCliamp && cliampPlayer && cliampPlayer.positionSupported) cliampPlayer.positionChanged() } // compat: removed in Task 12
  function cliampElapsedMs() { return cliampPositionMs() }                                 // compat: removed in Task 12
  function senderPositionMs(nowMs) { return core.selectors.senderPositionMs(store.getState(), nowMs || Date.now()) } // compat: removed in Task 12
  // Panel.qml tells a bad value from its return; the slice drops one too.
  function setHost(h) { var v = String(h || "").trim(); if (v !== "" && !Model.isValidHost(v)) return false; patch({ host: v }); return true } // compat: removed in Task 12
  function setMassUrl(u) { var v = String(u || "").trim().replace(/\/+$/, ""); if (v !== "" && !Model.isMassUrl(v)) return false; patch({ mass: { url: v } }); return true } // compat: removed in Task 12
  function setRoonAddress(a) { var v = String(a || "").trim(); if (v !== "" && !Model.isRoonAddress(v)) return false; patch({ roon: { address: v } }); return true } // compat: removed in Task 12

  // ------------------------------------------------------------ start

  property var subscriptions: []

  // The shell hands the manifest over after the service is created.
  onManifestChanged: if (manifest && manifest.version) logLine("info", "plugin version " + manifest.version)

  Component.onCompleted: {
    core.installTimers(timerHost)
    store = core.createStore(makePorts())
    subscriptions = [
      store.views$.subscribe(function (v) {
        if (v.bar !== root.barViewNow) root.barViewNow = v.bar
        if (v.card !== root.cardViewNow) root.cardViewNow = v.card
        if (v.settings !== root.settingsViewNow) root.settingsViewNow = v.settings
      }),
      store.state$.subscribe(function (s) { root.coreState = s })   // compat: removed in Task 12
    ]
    logLine("info", "KEF Now started" + (manifest && manifest.version ? " (plugin " + manifest.version + ")" : ""))
    sendCliampSnapshot()
    started = true
  }

  Component.onDestruction: {
    subscriptions.forEach(function (s) { s.unsubscribe() })
    if (store) store.dispose()
    store = null
  }
}
