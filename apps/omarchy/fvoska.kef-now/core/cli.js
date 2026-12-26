// The command line (bin/kef-now): every command answers from the state, and
// what it changes goes out as the same events the windows send, so both follow
// the same rules.
//
// run(state, argv) → {
//   ok, lines: [a line: text | view text { key, args } | a list of those],
//   data: the same for programs (kef-now --json),
//   events: to dispatch,
//   wait: true when the answer is not known yet: ask the same again,
//   then: a command to ask until it no longer waits (how a change went) }
var Model = require("../Model.js")
var E = require("./events.js").E
var sel = require("./selectors.js")
var controls = require("./eq/controls.js")
var eqSlice = require("./slices/eq.js")
var settingsSlice = require("./slices/settings.js")
var eqProfile = require("./eq/profile.js")
var view = require("./tune/view.js")
var eqView = require("./eq/view.js")
var session = require("./tune/session.js")

// The controls by the names commands use.
var NAMES = {
  desk: "desk", wall: "wall", treble: "treble", bass: "bass", phase: "phase", balance: "balance", subs: "subCount",
  "sub-out": "subOut", "sub-preset": "subPreset", "sub-adapter": "subAdapter", "sub-stereo": "subStereo", sub: "sub",
  "sub-below": "subLowPass", "speakers-above": "highPass", "sub-polarity": "subPolarity"
}

function t(key, args) { return { key: key, args: args || [] } }
function good(lines, more) { return Object.assign({ ok: true, lines: [].concat(lines), data: null, events: [] }, more) }
function bad(line, more) { return Object.assign({ ok: false, lines: [].concat(line), data: null, events: [] }, more) }
function waiting(line, events) { return { ok: true, wait: true, lines: line ? [line] : [], data: null, events: events || [] } }
function ev(type, payload) { return Object.assign({ type: type }, payload) }
function round1(v) { return Math.round(v * 10) / 10 }

// Runs fn(values) once the speaker's EQ is known.
function withEq(state, fn) {
  if (state.settings.host === "") return bad(t("status.noSpeaker"))
  if (state.speaker.connection === "reconnecting") return bad(t("status.reconnecting"))
  if (state.speaker.connection !== "connected") return waiting(t("status.connecting"))
  // Asked again each time: the EQ is read on while commands come.
  var ask = [ev(E.UI_EQ_ASK)]
  if (!state.eq.open && !state.eq.asked) return waiting(t("eq.loading"), ask)
  if (state.eq.status === "missing") return bad(t("eq.missing", [state.eq.detail]))
  if (state.eq.status === "failed") return bad(t("eq.failed", [state.eq.detail]))
  if (state.eq.status !== "ready" && !state.tune.run) return waiting(t("eq.loading"), ask)
  var r = fn(eqSlice.shown(state.eq))
  r.events = ask.concat(r.events)
  return r
}
// Runs fn() unless a calibration is on.
function idle(state, fn) { return state.tune.run ? bad(t("cli.running")) : fn() }

// ------------------------------------------------------------ the EQ

function nameOf(id) { return Object.keys(NAMES).filter(function (n) { return NAMES[n] === id })[0] }

function showEq(state, values) {
  var data = {}
  var lines = []
  controls.rows(values, eqSlice.ranges(state), null).forEach(function (g) {
    g.rows.forEach(function (r) {
      var name = nameOf(r.id)
      var value
      if (r.kind === "level") value = r.on ? r.text : t("cli.off")
      else if (r.kind === "switch") value = t(r.value ? "cli.on" : "cli.off")
      else value = r.options.filter(function (o) { return o.value === r.value })[0].label
      data[name] = r.kind === "level" && !r.on ? "off" : r.value
      var here = view.here(state, values, r.id)
      lines.push([(name + "                ").slice(0, 16), value].concat(here ? ["  (", here, ")"] : []))
    })
  })
  return good(lines, { data: data })
}

// One "name value" → { patch } or { error }.
function parseControl(state, values, name, text) {
  var c = controls.CONTROLS.filter(function (x) { return x.id === NAMES[name] })[0]
  if (!c) return { error: t("cli.noControl", [String(name), Object.keys(NAMES).join(", ")]) }
  if (!(c.field in values)) return { error: t("cli.notHere", [name]) }
  var word = String(text === undefined ? "" : text).toLowerCase()
  var patch = {}
  if (c.on && c.on in values && (word === "off" || word === "on")) {
    patch[c.on] = word === "on"
    return { patch: patch }
  }
  if (c.kind === "switch") {
    if (word !== "on" && word !== "off") return { error: t("cli.oneOf", [name, "on, off"]) }
    patch[c.field] = word === "on"
    return { patch: patch }
  }
  if (c.kind === "level") {
    var r = eqSlice.ranges(state)[c.field]
    var n = Number(word.replace("−", "-").replace(/(db|hz)$/, ""))
    if (word === "" || !isFinite(n) || (r && (n < r[0] || n > r[1])))
      return { error: t("cli.range", [name, r ? r[0] : "?", r ? r[1] : "?", c.unit + (c.on ? ", off" : "")]) }
    patch[c.field] = n
    if (c.on && c.on in values) patch[c.on] = true
    return { patch: patch }
  }
  var hit = controls.choices(c.field).filter(function (o) { return String(o) === word })[0]
  if (hit === undefined) return { error: t("cli.oneOf", [name, controls.choices(c.field).join(", ")]) }
  patch[c.field] = hit
  return { patch: patch }
}

function eq(state, args) {
  if (args[0] === "window") return good(t("cli.opened"), { events: [ev(E.UI_EQ_OPEN)] })
  if (args[0] === "close") return good(t("cli.closed"), { events: [ev(E.UI_EQ_CLOSE)] })
  return withEq(state, function (values) {
    if (args.length === 0) return showEq(state, values)
    if (args[0] === "done") {
      if (state.eq.writing || state.eq.load || Object.keys(state.eq.pending).length > 0) return waiting(null)
      return state.eq.error !== "" ? bad(t("eq.writeFailed", [state.eq.error])) : showEq(state, values)
    }
    return idle(state, function () {
      if (args[0] === "undo") {
        if (!eqSlice.canReset(state.eq)) return good(t("cli.nothingToUndo"))
        return good([], { events: [ev(E.UI_EQ_RESET)], then: ["eq", "done"] })
      }
      var patch = {}
      var now = values
      var events = []
      for (var i = 0; i < args.length; i += 2) {
        var p = parseControl(state, now, args[i], args[i + 1])
        if (p.error) return bad(p.error)
        // Each as a change by hand, in order: a preset, then its level.
        events.push(ev(E.UI_EQ_SET, { values: p.patch, byHand: true }))
        Object.assign(patch, p.patch)
        now = Object.assign({}, now, controls.follow(p.patch, now, state.eq.model))
      }
      return good([], { events: events, then: ["eq", "done"] })
    })
  })
}

// One EQ for all inputs: on, off, or copied now.
function sameEverywhere(state, args) {
  if (args[0] === "off") return good(t("cli.off"), { events: [ev(E.UI_SETTINGS_CHANGED, { patch: { sameEq: false } })] })
  return withEq(state, function () {
    if (state.eq.inputs === null && !state.eq.noInputs) return waiting(null)
    var v = eqView.allInputsView(state)
    if (!v) return bad(t("cli.noInputs"))
    if (args[0] === "done") return state.eq.copying ? waiting(null) : v.error ? bad(v.error) : good([[t(v.on ? "cli.on" : "cli.off"), ". ", v.text]])
    if (args[0] === undefined) return good([[t(v.on ? "cli.on" : "cli.off"), ". ", v.text]], { data: { on: v.on, others: v.others } })
    return idle(state, function () {
      if (args[0] === "on") return good([], { events: [ev(E.UI_SETTINGS_CHANGED, { patch: { sameEq: true } })], then: ["eq-all", "done"] })
      if (args[0] === "now") return good([], { events: [ev(E.UI_EQ_SAME)], then: ["eq-all", "done"] })
      return bad(t("cli.oneOf", ["eq-all", "on, off, now"]))
    })
  })
}

// ------------------------------------------------------------ calibration

function progressLine(state) {
  var r = view.runView(state)
  var parts = [r.title]
  if (r.phase === "countdown") parts.push(" ", String(r.left))
  if (r.detail) parts.push(" · ", r.detail)
  if (r.channel) parts.push(" · ", t("tune.channel." + r.channel))
  if (r.volume) parts.push(" · ", r.volume)
  if (r.fraction > 0) parts.push(" · " + Math.round(r.fraction * 100) + "%")
  if (r.timeLeft) parts.push(" · ", r.timeLeft)
  return { line: parts, data: { phase: r.phase, step: state.tune.run.step, total: state.tune.run.total, fraction: r.fraction, left: r.left } }
}

function outcome(state) {
  var u = state.tune
  if (u.run) {
    var p = progressLine(state)
    return Object.assign(waiting(p.line), { data: p.data })
  }
  if (u.failure) return bad(view.errorText(u.failure), { data: { error: u.failure.error, text: u.failure.text } })
  return u.session ? room(state) : bad(t("cli.notMeasured"))
}

function begin(state, type) {
  if (state.settings.host === "") return bad(t("status.noSpeaker"))
  if (!sel.connected(state)) return bad(t("tune.error.offline"))
  return idle(state, function () {
    var warning = view.filtersView(state.tune.devices, state.settings.calibration.output)
    return good(warning ? [warning] : [], { events: [ev(E.UI_EQ_ASK), ev(type)], then: ["progress"] })
  })
}

function calibrate(state, args) {
  switch (args[0]) {
  case undefined: return begin(state, E.UI_TUNE_CALIBRATE)
  case "stop": return state.tune.run ? good([], { events: [ev(E.UI_TUNE_CANCEL)], then: ["stopped"] }) : bad(t("cli.notRunning"))
  case "now": return state.tune.run ? good(t("tune.phase.sweep"), { events: [ev(E.UI_TUNE_GO)] }) : bad(t("cli.notRunning"))
  }
  return bad(t("cli.oneOf", ["calibrate", "stop, now"]))
}

// The values commands about the room go by: the EQ as far as it is known.
function valuesNow(state) {
  if (state.eq.profile) return eqSlice.shown(state.eq)
  var s = state.tune.session
  return s.best >= 0 ? Object.assign({}, s.original, s.results[s.best].values) : s.original
}

function room(state) {
  if (!state.tune.session) return bad(t("cli.notMeasured"))
  var values = valuesNow(state)
  var c = view.chart(state, values)
  var u = view.tuneView(state, values, true)
  var lines = [[t("chart.error"), " (", c.target.label, "): ", t("chart.before"), " " + c.before + " dB"]
    .concat(c.now ? [", ", c.now.label, " " + c.now.rms + " dB"] : [])]
  ;[u.result, u.resultSub, u.warning, u.fans.problem, u.fans.note, u.filters, c.rough ? t("chart.roughHint") : null, c.fixedChanged ? t("chart.fixedChanged") : null].forEach(function (x) {
    if (x) lines.push(x)
  })
  if (c.dips.length > 0) lines.push(t("chart.dips", [c.dips.map(function (d) { return d.hz + " Hz (−" + d.db + " dB)" }).join(", ")]))
  if (c.miss !== null) lines.push(t(c.missBig ? "chart.missBig" : "chart.miss", [c.miss.toFixed(1)]))
  return good(lines, { data: {
    target: session.target(state).id, before: c.before, now: c.now ? c.now.rms : null, dips: c.dips, predictionOff: c.miss, measuredAt: state.tune.session.at
  } })
}

function sweeps(state, args) {
  var s = state.tune.session
  if (args[0] === "done") {
    var f = state.tune.file
    if (f && f.status === "busy") return waiting(null)
    var how = view.fileView(f)
    return how ? (how.failed ? bad(how.text) : good(how.text)) : good([])
  }
  if (args[0] === "import" || args[0] === "export") {
    return idle(state, function () {
      if (!args[1]) return bad(t("cli.oneOf", ["sweeps " + args[0], "FILE"]))
      if (args[0] === "export" && !s) return bad(t("cli.notMeasured"))
      return good([], { events: [ev(args[0] === "import" ? E.UI_TUNE_IMPORT : E.UI_TUNE_EXPORT, { path: String(args[1]) })], then: ["sweeps", "done"] })
    })
  }
  if (!s) return bad(t("cli.notMeasured"))
  if (args[0] === "delete") {
    return idle(state, function () {
      if (args[1] === "all") return good(t("sweeps.deletedAll"), { events: [ev(E.UI_TUNE_DELETE_ALL)] })
      var id = /^\d+$/.test(String(args[1])) ? Number(args[1]) : -1
      if (!s.results[id]) return bad(t("cli.noSweep", [String(args[1] || "")]))
      if (!session.deletable(s, id)) return bad(t("sweeps.needed"))
      return good(t("cli.deleted", [view.whatText(s.results[id])]), { events: [ev(E.UI_TUNE_DELETE, { id: id })] })
    })
  }
  var values = valuesNow(state)
  var v = view.sweeps(state, values)
  var events = []
  var rows = v.rows
  if (args[0] !== undefined) {
    rows = v.rows.filter(function (r) { return String(r.id) === String(args[0]) })
    if (rows.length === 0) return bad(t("cli.noSweep", [String(args[0])]))
    events.push(ev(E.UI_TUNE_SELECT, { id: rows[0].id }))
  }
  var lines = rows.map(function (r) {
    var line = [("   " + r.id).slice(-3) + "  " + ("     " + r.rms.toFixed(1)).slice(-5) + " dB  ", r.label]
    r.details.forEach(function (d, i) { line.push(i === 0 ? "  (" : ", ", d) })
    if (r.details.length > 0) line.push(")")
    if (r.best) line.push("  ← ", t("chart.best"))
    if (r.now) line.push("  ← ", t("chart.inUse"))
    return line
  })
  if (v.sub && args[0] === undefined) {
    lines.push("", t("chart.subTitle"))
    v.sub.forEach(function (x) { lines.push(["     " + ("     " + x.rms.toFixed(1)).slice(-5) + " dB  ", x.label, "  (", x.detail, ")"].concat(x.best ? ["  ← ", t("chart.best")] : [])) })
  }
  return good(lines, { events: events, data: rows.map(function (r) {
    var x = s.results[r.id]
    return { id: r.id, kind: x.kind, axis: x.axis, level: x.level, levels: x.levels, distance: r.rms, best: r.best, inUse: r.now }
  }) })
}

// What each setting typically does, and does here.
function effects(state) {
  var values = state.eq.profile || state.tune.session ? valuesNow(state) : {}
  var list = view.effects(state, controls.subOn(values))
  var lines = []
  list.forEach(function (e) {
    lines.push([e.label, ": ", e.about])
    if (e.measured) e.strongest.forEach(function (x) { lines.push(["    ", x]) })
    else lines.push(["    ", t("chart.typicalOnly")])
  })
  return good(lines, { data: list.map(function (e) { return { setting: nameOf(e.id), measured: e.measured } }) })
}

function curves(state) {
  if (!state.tune.session) return bad(t("cli.notMeasured"))
  return good(view.chartText(state, valuesNow(state)).replace(/\n$/, ""))
}

// ------------------------------------------------------------ profiles

function profileList(list) {
  return good(list.map(function (p) {
    return [p.name, "  ", p.rms ? t("profile.detail", [p.rms.before.toFixed(1), p.rms.after.toFixed(1), p.target ? view.targetText(p.target.id, p.target.name) : t("target.flat")]) : t("profile.byHand")]
  }), { data: list.map(function (p) { return { id: p.id, name: p.name, at: p.at, values: p.values, rms: p.rms } }) })
}

function profile(state, args) {
  var list = state.profiles.list
  function named(name) {
    var hits = list.filter(function (p) { return p.name.toLowerCase() === String(name || "").trim().toLowerCase() || p.id === name })
    return hits[0]
  }
  function one(fn) {
    var p = named(args[1])
    return p ? fn(p) : bad(t("cli.noProfile", [String(args[1] || "")]))
  }
  // Those on the speaker need it to be there, and read; without it, only ours.
  var there = sel.connected(state) && !state.tune.run && state.eq.status !== "missing" && state.eq.status !== "failed"
  function withSpeakers(fn) {
    if (!there) return fn([])
    return withEq(state, function () {
      return state.eq.inputs === null && !state.eq.noInputs ? waiting(null) : fn(eqView.speakerRows(state))
    })
  }
  function onSpeaker(rows, name) {
    return rows.filter(function (p) { return p.plainName.toLowerCase() === String(name || "").trim().toLowerCase() && p.plainName !== "" })[0]
  }
  function remembered(name) {
    return eqView.rememberedRows(state).filter(function (p) { return p.name.toLowerCase() === String(name || "").trim().toLowerCase() })[0]
  }
  switch (args[0]) {
  case undefined: case "list":
    return withSpeakers(function (rows) {
      if (list.length + rows.length === 0) return good(t("profile.empty"), { data: [] })
      var r = profileList(list)
      var theirs = eqView.rememberedRows(state)
      if (rows.length === 0) return r
      return good([[t("profile.onSpeaker"), ":"]].concat(rows.map(function (p) {
        return [p.active ? "* " : "  ", p.name, "  ", p.detail]
      }), theirs.length > 0 ? ["", [t("profile.fromApp"), ":"]].concat(theirs.map(function (p) { return ["  ", p.name, "  ", p.detail] })) : [],
      ["", [t("profile.inKefNow"), ":"]], list.length > 0 ? r.lines.map(function (x, i) {
        var same = Object.keys(eqProfile.diff(eqSlice.shown(state.eq), list[i].values)).length === 0
        return ["  ", x].concat(same ? [" · ", t("profile.same")] : [])
      }) : [["  ", t("profile.empty")]]),
      { data: r.data.concat(rows.map(function (p) { return { name: p.plainName, onSpeaker: true, inputs: p.inputs, active: p.active, values: p.values } }),
        theirs.map(function (p) { return { name: p.name, fromKefConnect: true, values: p.values } })) })
    })
  case "copy":
    return withSpeakers(function (rows) {
      var p = onSpeaker(rows, args[1])
      return p ? good(t("cli.saved", [p.plainName]), { events: [ev(E.UI_PROFILE_COPY, { name: p.plainName, values: p.values })] })
        : bad(t("cli.noProfile", [String(args[1] || "")]))
    })
  case "save":
    if (String(args[1] || "").trim() === "") return bad(t("cli.needName"))
    return withEq(state, function () {
      return idle(state, function () { return good(t("cli.saved", [String(args[1]).trim()]), { events: [ev(E.UI_PROFILE_SAVE, { name: args[1] })] }) })
    })
  case "apply":
    // Ours by that name first, then the speaker's, then KEF Connect's that were seen.
    if (!named(args[1])) {
      return withSpeakers(function (rows) {
        // The one that is on but was changed here: back to how it was.
        var p = onSpeaker(rows, args[1])
        if (!p || p.active) p = remembered(args[1]) || p
        if (!p) return bad(t("cli.noProfile", [String(args[1] || "")]))
        return idle(state, function () { return good([], { events: [ev(E.UI_EQ_LOAD, { raw: p.raw })], then: ["eq", "done"] }) })
      })
    }
    return one(function (p) {
      return withEq(state, function () {
        return idle(state, function () { return good([], { events: [ev(E.UI_PROFILE_APPLY, { id: p.id })], then: ["eq", "done"] }) })
      })
    })
  case "rename":
    if (String(args[2] || "").trim() === "") return bad(t("cli.needName"))
    return one(function (p) { return good(t("cli.renamed", [p.name, String(args[2]).trim()]), { events: [ev(E.UI_PROFILE_RENAME, { id: p.id, name: args[2] })] }) })
  case "delete":
    return one(function (p) { return good(t("cli.deleted", [p.name]), { events: [ev(E.UI_PROFILE_DELETE, { id: p.id })] }) })
  case "forget":
    var gone = remembered(args[1])
    return gone ? good(t("cli.deleted", [gone.name]), { events: [ev(E.UI_PROFILE_FORGET, { id: gone.id })] }) : bad(t("cli.noProfile", [String(args[1] || "")]))
  }
  return bad(t("cli.oneOf", ["profile", "list, save, apply, copy, rename, delete, forget"]))
}

// ------------------------------------------------------------ the setup

function calibrationPatch(p) { return ev(E.UI_SETTINGS_CHANGED, { patch: { calibration: p } }) }

// list: "sources" | "sinks"; field: the setting it is kept in.
function device(state, args, list, field) {
  var d = state.tune.devices
  if (d.status === "idle") return waiting(null, [ev(E.UI_TUNE_DEVICES)])
  if (d.status === "looking") return waiting(null)
  if (d.status === "failed") return bad(view.errorText(d.error))
  var chosen = state.settings.calibration[field]
  if (args[0] === undefined) {
    var auto = d[list].filter(function (x) { return x.match })[0]
    return good(d[list].map(function (x) {
      var used = chosen !== "" ? x.name === chosen : x === auto
      return [used ? "* " : "  ", x.label, "  [" + x.name + "]"].concat(x.muted ? ["  ", t("cli.muted")] : [])
    }).concat([view.filtersView(d, state.settings.calibration.output)].filter(function (x) { return x !== null && list === "sinks" })),
    { data: d[list], events: [ev(E.UI_TUNE_DEVICES)] })
  }
  var patch = {}
  patch[field] = ""
  if (args[0] === "auto") return good(t("cli.auto"), { events: [calibrationPatch(patch)] })
  var word = String(args[0]).toLowerCase()
  var hit = d[list].filter(function (x) { return x.name === args[0] })[0]
    || d[list].filter(function (x) { return (x.label + " " + x.name).toLowerCase().indexOf(word) >= 0 })[0]
  if (!hit) return bad(t("cli.noDevice", [String(args[0])]))
  patch[field] = hit.name
  return good(hit.label, { events: [calibrationPatch(patch)] })
}

function mic(state, args) {
  if (args[0] !== "file") return device(state, args, "sources", "mic")
  var c = state.tune.cal
  if (args[1] === undefined) {
    var file = state.settings.calibration.file
    return file === "" ? good(t("cli.noMicFile"), { data: "" }) : good(file, { data: file })
  }
  if (args[1] === "none") return good(t("cli.noMicFile"), { events: [ev(E.UI_TUNE_CAL_FILE, { path: "" })] })
  if (args[1] === "done") {
    if (c.status === "reading") return waiting(null)
    return c.error ? bad(view.errorText(c.error)) : good([[c.info.name, "  ", t(c.info.up ? "tune.pointUp" : "tune.pointAt")]], { data: c.info })
  }
  return good([], { events: [ev(E.UI_TUNE_CAL_FILE, { path: args[1] })], then: ["mic", "file", "done"] })
}

function target(state, args) {
  var known = ["harman", "bk", "flat"]
  var now = session.target(state)
  if (args[0] === undefined) return good(view.targetText(now.id, now.name), { data: now.id })
  if (args[0] === "done") {
    if (state.tune.targetError) return bad(view.errorText(state.tune.targetError))
    return now.id === "file" ? good(view.targetText(now.id, now.name)) : waiting(null)
  }
  if (known.indexOf(args[0]) >= 0) return good(view.targetText(args[0], ""), { events: [calibrationPatch({ target: args[0] })] })
  if (args[0] === "file" && args[1] === undefined && state.tune.ownTarget) return good(view.targetText("file", state.tune.ownTarget.name), { events: [calibrationPatch({ target: "file" })] })
  var path = args[0] === "file" ? args[1] : args[0]
  if (!path || path.charAt(0) !== "/") return bad(t("cli.oneOf", ["target", known.join(", ") + ", file PATH"]))
  // Off the file first, so that "done" waits for the new one.
  return good([], { events: [calibrationPatch({ target: "flat" }), ev(E.UI_TUNE_TARGET_FILE, { path: path })], then: ["target", "done"] })
}

function subToo(state, args) {
  if (args[0] === undefined) return good(t(state.settings.calibration.sub ? "cli.on" : "cli.off"), { data: state.settings.calibration.sub })
  if (args[0] !== "on" && args[0] !== "off") return bad(t("cli.oneOf", ["calibrate-sub", "on, off"]))
  return good(t("cli." + args[0]), { events: [calibrationPatch({ sub: args[0] === "on" })] })
}

// The speaker's volume for the sweeps: automatic, or a number.
function sweepVolume(state, args) {
  var v = view.volumeView(state)
  if (args[0] === undefined) return good([v.auto ? t("cli.volumeAuto") : String(v.value), v.hint], { data: v.auto ? "auto" : v.value })
  if (args[0] === "auto") return good(t("cli.volumeAuto"), { events: [calibrationPatch({ volume: -1 })] })
  var n = args[0] === "" ? NaN : Number(args[0])
  if (!isFinite(n) || n < v.from || n > v.to) return bad(t("cli.range", ["calibrate-volume", v.from, v.to, t("cli.orAuto")]))
  return good(String(Math.round(n)), { events: [calibrationPatch({ volume: Math.round(n) })] })
}

// ------------------------------------------------------------ the rest of KEF Now

function volume(state, args) {
  if (args[0] === undefined) return good(String(state.speaker.volume), { data: state.speaker.volume })
  var n = Number(args[0])
  if (!isFinite(n) || n < 0 || n > state.speaker.maxVolume) return bad(t("cli.range", ["volume", 0, state.speaker.maxVolume, ""]))
  if (!sel.connected(state)) return bad(t("tune.error.offline"))
  if (state.tune.run) return bad(t("cli.running"))
  return good(String(Math.round(n)), { events: [ev(E.UI_VOLUME_SET, { value: n })] })
}

function input(state, args) {
  var known = sel.availableSources(state).map(function (x) { return typeof x === "string" ? x : x.raw })
  if (args[0] === undefined) return good(state.speaker.source, { data: { now: state.speaker.source, all: known } })
  if (known.indexOf(args[0]) < 0) return bad(t("cli.oneOf", ["input", known.join(", ")]))
  if (!sel.connected(state)) return bad(t("tune.error.offline"))
  return idle(state, function () { return good(args[0], { events: [ev(E.UI_SOURCE_SELECT, { raw: args[0] })] }) })
}

// settings.json, key by key: "roon.enabled true". The rules are the settings' own.
function config(state, args) {
  var file = JSON.parse(settingsSlice.toFileText(state.settings))
  if (args[0] === undefined) return good(JSON.stringify(file, null, 2), { data: file })
  var keys = String(args[0]).split(".")
  var at = keys.reduce(function (o, k) { return o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined }, file)
  if (at === undefined || (at !== null && typeof at === "object")) {
    return at === undefined ? bad(t("cli.noSetting", [String(args[0])])) : good(JSON.stringify(at, null, 2), { data: at })
  }
  if (args[1] === undefined) return good(String(at), { data: at })
  var value = typeof at === "string" ? String(args[1]) : args[1] === "true" ? true : args[1] === "false" ? false : Number(args[1])
  if (typeof value !== typeof at || (typeof value === "number" && !isFinite(value))) return bad(t("cli.badSetting", [args[0], String(args[1])]))
  var event
  if (args[0] === "limitMin" || args[0] === "limitMax") event = ev(E.UI_LIMIT_EDITED, { which: args[0] === "limitMin" ? "min" : "max", value: value })
  else {
    var path = keys[0] === "musicAssistant" ? ["mass"].concat(keys.slice(1)) : keys
    event = ev(E.UI_SETTINGS_CHANGED, { patch: path.reduceRight(function (inner, k) { var o = {}; o[k] = inner; return o }, value) })
  }
  var next = JSON.parse(settingsSlice.toFileText(settingsSlice.reduce(state.settings, event, state)))
  var kept = keys.reduce(function (o, k) { return o[k] }, next)
  if (kept === at && value !== at) return bad(t("cli.badSetting", [args[0], String(args[1])]))
  return good(String(kept), { events: [event], data: kept })
}

var COMMANDS = {
  eq: eq,
  "eq-all": sameEverywhere,
  calibrate: calibrate,
  measure: function (state) { return begin(state, E.UI_TUNE_MEASURE) },
  progress: outcome,
  // After a stop: the same, but being stopped is what was asked for.
  stopped: function (state) {
    var r = outcome(state)
    return !r.wait && state.tune.failure && state.tune.failure.error === "cancelled" ? Object.assign(r, { ok: true }) : r
  },
  room: room,
  sweeps: sweeps,
  effects: effects,
  curves: curves,
  "old-eq": function (state) {
    if (!state.tune.session) return bad(t("cli.notMeasured"))
    return withEq(state, function () { return idle(state, function () { return good([], { events: [ev(E.UI_TUNE_PUT_BACK)], then: ["eq", "done"] }) }) })
  },
  profile: profile,
  mic: mic,
  output: function (state, args) { return device(state, args, "sinks", "output") },
  target: target,
  "calibrate-sub": subToo,
  "calibrate-volume": sweepVolume,
  // What avahi-browse saw (kef-now find runs it).
  found: function (state, args) {
    var list = Model.parseAvahi(String(args[0] || "").slice(0, 256 * 1024))
    if (list.length === 0) return bad(t("discovery.none"))
    return good(list.map(function (x) { return [x.host === state.settings.host ? "* " : "  ", x.host + "  ", x.name + "  ", x.model] })
      .concat([t("cli.useIt", [list[0].host])]), { data: list })
  },
  volume: volume,
  input: input,
  config: config,
  "settings-window": function () { return good(t("cli.opened"), { events: [ev(E.UI_SETTINGS_OPEN)] }) }
}

function run(state, argv) {
  var command = Object.prototype.hasOwnProperty.call(COMMANDS, argv[0]) ? COMMANDS[argv[0]] : null
  return command ? command(state, argv.slice(1)) : bad(t("cli.noCommand", [String(argv[0] || "")]))
}

module.exports = { run: run, COMMANDS: COMMANDS, NAMES: NAMES }
