// Loads the plugin's real Service.qml with stand-ins for the shell, talks to a
// speaker on this machine (service-speaker.js) and uses the EQ window as a
// user would. Prints PASS or FAIL per check, then quits.
import QtQuick
import Quickshell
import "plugin"
import "config.js" as Config

Item {
  id: root
  property var service: null
  property int failed: 0
  function check(name, ok, got) {
    if (!ok) failed++
    console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : ": " + JSON.stringify(got)))
  }
  function eq() { return service.eqView }
  function row(id) {
    var out = null
    eq().groups.forEach(function (g) { g.rows.forEach(function (r) { if (r.id === id) out = r }) })
    return out
  }
  readonly property string config: "/home/test/.config/kef-now/"

  // Commands of the real bin/kef-now, by way of service-speaker.js.
  function takeCalls() {
    var x = new XMLHttpRequest()
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return
      if (x.status !== 200) { if (service) Qt.callLater(takeCalls); return }
      var c = JSON.parse(x.responseText)
      var y = new XMLHttpRequest()
      y.open("POST", "http://" + Config.host + "/answer")
      y.send(JSON.stringify({ id: c.id, text: c.args[1] === "cli" ? service.cli(c.args[2]) : "ok" }))
      takeCalls()
    }
    x.open("GET", "http://" + Config.host + "/next-call")
    x.send()
  }

  // [when ready, then do]: each step waits up to 5 s for its condition.
  property var steps: [
    ["the speaker connects", function () { return service.cardView.live }, function () { service.dispatch({ type: service.ev.UI_EQ_OPEN }) }],
    ["the EQ window opens with the speaker's EQ", function () { return eq().open && eq().ready && row("treble").value === 0.5 },
      function () { service.dispatch({ type: service.ev.UI_EQ_SET, values: { trebleAmount: -1.25 } }) }],
    ["a change shows at once", function () { return row("treble").text === "−1.25 dB" }, null],
    ["the devices are asked for", function () { return eq().tune.mic.options[0].label.key === "tune.autoNamed" }, function () { written.start() }],
    ["the change reached the speaker, with a decimal point and the rest kept", function () { return speakerHas.indexOf('"trebleAmount":-1.25') > 0 && speakerHas.indexOf('"odd":"kept"') > 0 && speakerHas.indexOf('"deskModeSetting":-3.0') > 0 },
      function () { service.dispatch({ type: service.ev.UI_PROFILE_SAVE, name: "Mine" }) }],
    ["a profile is saved to its file", function () { return JSON.parse(Quickshell.files[config + "eq-profiles.json"] || '{"profiles":[]}').profiles.length === 1 },
      function () { service.dispatch({ type: service.ev.UI_TUNE_CAL_FILE, path: "/dl/7154737_90deg.txt" }) }],
    ["the picked mic file is in the settings file", function () { return (Quickshell.files[config + "settings.json"] || "").indexOf("/mic/7154737_90deg.txt") > 0 },
      function () { service.dispatch({ type: service.ev.UI_TUNE_MEASURE }) }],
    ["a measurement runs and is saved", function () { return eq().chart !== null && eq().tune.run === null && (Quickshell.files["/home/test/.local/state/kef-now/calibration.json"] || "").length > 1000 },
      function () { longest = 0; service.dispatch({ type: service.ev.UI_TUNE_CALIBRATE }) }],
    ["a calibration runs to its end, applies and saves a profile", function () {
      return eq().tune.run === null && eq().tune.result !== null && eq().tune.result.key === "tune.result" && eq().profiles.length === 2
        && Quickshell.launched.some(function (x) { return x[0] === "notify-send" && x[3] === "KEF speaker calibrated" }) }, null],
    ["the curve was drawn live", function () { return mostDrawn > 200 }, null],
    ["working out the suggestion does not freeze the shell", function () { return longest < 250 },
      function () { console.log("     longest stall: " + longest + " ms"); service.dispatch({ type: service.ev.UI_EQ_CLOSE }) }],
    ["the window closes", function () { return eq().open === false }, function () { console.log("READY for commands"); takeCalls() }],
    ["the commands are done", function () { return Quickshell.files[config + "settings.json"].indexOf('"volumeStep": 7') > 0 }, null]
  ]
  property int step: 0
  property int waited: 0
  property string speakerHas: ""
  property int lives: 0
  property int mostDrawn: 0
  Connections {
    target: root.service
    function onLiveViewChanged() { if (root.service.liveView.on) root.mostDrawn = Math.max(root.mostDrawn, root.service.liveView.line.length) }
  }
  property real longest: 0
  property real lastTick: Date.now()
  Timer {
    interval: 5
    running: true
    repeat: true
    onTriggered: { var now = Date.now(); root.longest = Math.max(root.longest, now - root.lastTick); root.lastTick = now }
  }
  // What the mic hears, by what the sweep is for: a bump at 150 Hz and too much treble.
  function heard(label) {
    var axis = label.split(" ")[0]
    var level = Number(label.split(" ")[1])
    var db = []
    for (var i = 0; i < 240; i++) {
      var f = 20 * Math.pow(2, i / 24)
      var low = 1 / (1 + Math.pow(f / 200, 2))
      var v = -50 + 6 * Math.exp(-Math.pow(Math.log(f / 150) / 0.5, 2)) + 3 * (1 - 1 / (1 + Math.pow(f / 4000, 2))) + 0.5 * Math.sin(i / 3)
      if (axis === "desk") v += level * Math.exp(-Math.pow(Math.log(f / 170) / 0.5, 2))
      if (axis === "wall") v += level * low
      if (axis === "treble") v += level * (1 - 1 / (1 + Math.pow(f / 4000, 2)))
      if (axis === "bass") v += (label === "bass extra" ? 4 : -4) * low * low
      if (axis === "suggestion") v = -50 + 6.6 / (1 + Math.pow(f / 105, 2)) - 2.4 * (1 - 1 / (1 + Math.pow(f / 2500, 2)))
      db.push(Math.round(v * 100) / 100)
    }
    return db
  }
  Timer {
    id: written
    interval: 100
    repeat: true
    onTriggered: {
      var x = new XMLHttpRequest()
      x.onreadystatechange = function () { if (x.readyState === 4) root.speakerHas = x.responseText }
      x.open("GET", "http://" + Config.host + "/last-write")
      x.send()
    }
  }
  Timer {
    interval: 50
    running: root.service !== null
    repeat: true
    onTriggered: {
      if (step >= steps.length || failed > 0) { console.log("DONE " + failed); Qt.quit(); return }
      var s = steps[step]
      var ok = false
      try { ok = !!s[1]() } catch (e) { ok = false }
      waited += interval
      if (!ok && waited < (s[0].indexOf("calibration") > 0 || s[0].indexOf("commands") > 0 ? 30000 : 5000)) return
      check(s[0], ok, ok ? null : { eq: eq().statusText, tune: eq().tune, log: Quickshell.launched })
      waited = 0
      step++
      if (ok && s[2]) s[2]()
    }
  }

  Component.onCompleted: {
    Quickshell.files[config + "settings.json"] = JSON.stringify({ host: Config.host.replace(/:.*/, "") })
    Quickshell.files[config + "assumptions.json"] = '{ "eqPollSeconds": 60, "leaveSeconds": 1, "eqSettleMs": 20 }'
    Quickshell.commands = function (argv, stdin) {
      var ok = function (o) { return { code: 0, stdout: JSON.stringify(o) } }
      // In place of the secure connection: what was asked, to the same speaker.
      if (/kef-now-send$/.test(argv[2])) {
        var x = new XMLHttpRequest()
        x.open("POST", "http://" + Config.host + "/signed", false)
        x.send(stdin)
        return ok({ ok: x.status === 200, status: x.status, text: x.responseText, registered: true })
      }
      if (argv[3] === "devices") return ok({ ok: true, numpy: true, sources: [{ name: "u", label: "Umik-1", match: true, volumeDb: 0, muted: false }], sinks: [{ name: "k", label: "KEF", match: true, volumeDb: 0, muted: false, playing: [] }] })
      if (argv[3] === "cal") return ok({ ok: true, path: config + "mic/7154737_90deg.txt", name: "7154737_90deg.txt", serial: "7154737", up: true })
      if (argv[3] === "sweep") {
        var curve = heard(argv[argv.indexOf("--label") + 1])
        var out = ""
        for (var i = 0; i < 240; i += 24) out += JSON.stringify({ live: curve.slice(i, i + 24), from: i }) + "\n"
        lives++
        return { code: 0, stdout: out + JSON.stringify({ ok: true, db: curve, snrDb: 45, peakDb: -40, delayMs: 100, outputDb: 0, micDb: 0 }) + "\n" }
      }
      return { code: argv[0] === "mkdir" ? 0 : 1, stdout: "" }
    }
    var c = Qt.createComponent("plugin/Service.qml")
    if (c.status !== Component.Ready) { console.log("FAIL Service.qml loads: " + c.errorString()); Qt.quit(); return }
    service = c.createObject(root)
    check("Service.qml loads", service !== null, null)
  }
}
