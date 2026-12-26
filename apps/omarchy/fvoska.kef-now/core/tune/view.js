// What the EQ window shows of calibration: the chart, what each setting does,
// every sweep, the run as it goes, and the result.
var curves = require("./curves.js")
var Model = require("../../Model.js")
var fit = require("./fit.js")
var plan = require("./plan.js")
var session = require("./session.js")
var fansView = require("./fans-view.js")
var typical = require("./typical.js").typical
var controls = require("../eq/controls.js")

var PRESETS = ["harman", "bk", "flat"]
var SMOOTH = 6              // the drawn curves: 1/6 octave
var SWEEP_OVERHEAD_S = 2.3  // starting the helper and the players, the lead-in and the EQ, per sweep
// The levels a setting's typical effect is drawn at until it is swept.
var EXAMPLES = { desk: [-3, -6], wall: [-3, -6], treble: [-2, 2], bass: ["less", "extra"], sub: [-6, 6] }

function t(key, args) { return { key: key, args: args || [] } }
function plain(text) { return { text: String(text) } }
function db1(v) { return (Math.round(v * 10) / 10).toFixed(1) }
function shift(c, by) { return c.map(function (v) { return Math.round((v + by) * 100) / 100 }) }
function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) }

// ------------------------------------------------------------ texts

function hzText(f) { return plain(f >= 1000 ? (Math.round(f / 100) / 10) + " kHz" : Math.round(f) + " Hz") }

function levelText(axis, level) {
  return axis === "bass" ? controls.choiceKey("bassExtension", level) : plain(controls.number(level, 1) + " dB")
}

// What a sweep was for.
function whatText(what) {
  if (!what) return null
  if (what.kind === "axis") return t("tune.what.axis", [t("eq." + what.axis), levelText(what.axis, what.level)])
  if (what.kind === "sub") return t(what.high > 0 ? "tune.what.sub" : "tune.what.subFull", what.high > 0 ? [what.high, what.low] : [what.low])
  return t("tune.what." + what.kind)
}

// The settings of a sweep that are not neutral: [text].
function levelsTexts(levels) {
  return fit.AXES.filter(function (axis) {
    return has(levels, axis) && levels[axis] !== (axis === "sub" ? 0 : fit.NEUTRAL[axis])
  }).map(function (axis) { return t("tune.what.axis", [t("eq." + axis), levelText(axis, levels[axis])]) })
}

// ------------------------------------------------------------ the chart

// The y axis for these lists of dB: whole tens or fives around what is in
// the fit's range, at most 50 dB (a hole goes off the bottom).
function axis(lists, at, least) {
  var low = -least
  var high = least
  lists.forEach(function (c) {
    for (var k = at.from; k <= at.to; k++) {
      if (c[k] < low) low = c[k]
      if (c[k] > high) high = c[k]
    }
  })
  var step = high - low > 24 ? 10 : 5
  high = Math.min(Math.ceil(high / step) * step, 30)
  low = Math.max(Math.floor(low / step) * step, high - 50)
  return { from: low, to: high, step: step }
}

// The target as it is drawn: 0 dB around 1 kHz. zero: what to take off.
function drawnTarget(wanted) {
  var middle = curves.span([500, 2000])
  var zero = 0
  for (var k = middle.from; k <= middle.to; k++) zero += wanted.db[k] / (middle.to - middle.from + 1)
  return { db: shift(wanted.db, -zero), zero: zero }
}

function targetText(id, name) { return id === "file" ? t("target.file", [name]) : t("target." + id) }

// The EQ `values` in the room, or null without a measurement: { series,
// target, y, fit, before, now, dips, miss, fixedChanged }. Curves are moved to
// the target's level: only the shape counts.
function chart(state, values) {
  var s = state.tune.session
  if (!s) return null
  var at = session.range(state)
  var wanted = session.target(state)
  var target = drawnTarget(wanted)
  var position = s.positions[0]
  var fixed = session.sameFixed(s.fixed, values)
  var i = session.resultFor(s, values)
  var result = i >= 0 ? s.results[i] : null
  var levels = fit.levelsOf(values)
  // A setting that was not swept counts with its typical effect: a rough idea.
  var rough = !result && fixed && fit.unswept(position, levels).length > 0
  var predicted = result ? result.predicted : fixed ? fit.predict(position, levels, state.assumptions.values.typicalEffects) : null

  function line(id, label, db) {
    var score = session.score(state, db, wanted.db)
    return { id: id, label: label, db: shift(curves.smooth(db, SMOOTH), score.offset - target.zero), rms: score.rms }
  }
  var old = line("before", t(i === 0 ? "chart.now" : "chart.before"), s.results[0].db)
  var series = [old]
  var now = null
  // In drawing order: what was measured lies over what was predicted.
  if (predicted && i !== 0) series.push(now = line("predicted", t(rough ? "chart.rough" : "chart.predicted"), predicted))
  if (result && i !== 0) series.push(now = line("measured", t("chart.measured"), result.db))
  var latest = result ? result.db : predicted
  return {
    target: { label: targetText(wanted.id, wanted.name), db: target.db },
    series: series,
    y: axis([target.db].concat(series.map(function (x) { return x.db })), at, 10),
    fit: { from: at.from, to: at.to },
    before: Math.round(old.rms * 10) / 10,
    now: now ? { rms: Math.round(now.rms * 10) / 10, label: now.label } : null,
    rough: rough,
    dips: latest ? curves.dips(latest, wanted.db, at, state.assumptions.values.fitDipCapDb, 3) : [],
    // How far the last prediction was off; null without both.
    miss: result && result.predicted ? Math.round(curves.distance(result.db, result.predicted, at) * 10) / 10 : null,
    missBig: !!result && !!result.predicted && curves.distance(result.db, result.predicted, at) > state.assumptions.values.predictionWarnDb,
    fixedChanged: !fixed && !result
  }
}

// ------------------------------------------------------------ each setting

// Where an effect is strongest: { db, hz }.
function strongest(db, at) {
  var best = at.from
  for (var k = at.from; k <= at.to; k++) if (Math.abs(db[k]) > Math.abs(db[best])) best = k
  return { db: db[best], hz: hzText(curves.FREQS[best]) }
}

// One small chart per setting: what the swept levels add here, over what they
// typically do; only the typical until it is swept. withSub: there is a sub.
function effects(state, withSub) {
  var s = state.tune.session
  var numbers = state.assumptions.values.typicalEffects
  var at = session.range(state)
  var list = fit.AXES.filter(function (a) { return a !== "sub" || withSub }).map(function (name) {
    var position = s ? s.positions[0] : null
    var known = position && position.effects[name] ? position.effects[name] : []
    var base = position && known.length > 0 ? position.levels[name] : fit.NEUTRAL[name] || 0
    // The sub's effect is known for every level: two are enough to see it.
    if (name === "sub" && known.length > 2) {
      var ends = [base - 6, base + 6]
      known = known.filter(function (e) { return ends.indexOf(e.level) >= 0 })
    }
    var measured = known.length > 0
    var levels = measured ? known.map(function (e) { return e.level }) : EXAMPLES[name]
    var usual = levels.map(function (l) {
      return shift(curves.subtract(typical(name, l, numbers), typical(name, base, numbers)), 0)
    })
    return {
      id: name, label: t("eq." + name), about: t("eq.about." + name), measured: measured,
      series: levels.map(function (l, i) {
        return { id: "level" + (i + 1), label: levelText(name, l), db: measured ? shift(curves.smooth(known[i].db, SMOOTH), 0) : usual[i] }
      }),
      // Dashed behind the measured ones.
      typical: measured ? usual : [],
      strongest: measured ? known.map(function (e, i) {
        var x = strongest(curves.smooth(e.db, SMOOTH), at)
        return t("tune.strongest", [levelText(name, e.level), controls.number(x.db, 1), x.hz])
      }) : []
    }
  })
  var y = axis([].concat.apply([], list.map(function (x) { return x.series.map(function (y) { return y.db }).concat(x.typical) })), at, 5)
  return list.map(function (x) { return Object.assign({ y: y, fit: { from: at.from, to: at.to } }, x) })
}

// What a control does here at the level it is at, for the Controls tab: null
// when it is neutral or not measured.
function here(state, values, id) {
  var s = state.tune.session
  if (!s || fit.AXES.indexOf(id) < 0) return null
  var level = fit.levelsOf(values)[id]
  if (level === undefined) return null
  var e = fit.effect(s.positions[0], id, level)
  if (!e) return null
  var x = strongest(curves.smooth(e, SMOOTH), session.range(state))
  return Math.abs(x.db) < 0.3 ? null : t("eq.here", [controls.number(x.db, 1), x.hz])
}

// ------------------------------------------------------------ all sweeps

// Every swept EQ, the nearest to the target first, and the one to look at.
function sweeps(state, values) {
  var s = state.tune.session
  if (!s) return { rows: [], chosen: null, sub: null }
  var at = session.range(state)
  var wanted = session.target(state)
  var target = drawnTarget(wanted)
  var now = session.resultFor(s, values)
  var scores = s.results.map(function (r) { return session.score(state, r.db, wanted.db) })
  var chosen = state.tune.selected >= 0 ? state.tune.selected : s.best >= 0 ? s.best : s.results.length - 1
  var rows = s.results.map(function (r, i) {
    return {
      id: i, label: whatText(r), details: r.kind === "axis" || r.kind === "neutral" || r.kind === "again" ? [] : levelsTexts(r.levels),
      rms: Math.round(scores[i].rms * 10) / 10, change: Math.round((scores[i].rms - scores[0].rms) * 10) / 10,
      best: i === s.best, now: i === now, chosen: i === chosen, canDelete: session.deletable(s, i)
    }
  }).sort(function (a, b) { return scores[a.id].rms - scores[b.id].rms || a.id - b.id })
  function line(id, i, label) { return { id: id, label: label, db: shift(curves.smooth(s.results[i].db, SMOOTH), scores[i].offset - target.zero) } }
  var series = chosen === 0 ? [line("measured", 0, whatText(s.results[0]))]
    : [line("before", 0, whatText(s.results[0])), line("measured", chosen, whatText(s.results[chosen]))]
  return {
    rows: rows,
    chosen: {
      series: series, target: { label: targetText(wanted.id, wanted.name), db: target.db },
      y: axis([target.db].concat(series.map(function (x) { return x.db })), at, 10), fit: { from: at.from, to: at.to }
    },
    // The crossovers, by how near the bass came at each one's best level.
    sub: s.sub ? s.sub.tried.slice().sort(function (a, b) { return a.rms - b.rms }).map(function (x) {
      return {
        label: whatText({ kind: "sub", high: x.high, low: x.low }), rms: Math.round(x.rms * 10) / 10,
        detail: t(x.inverted ? "tune.subInverted" : "tune.subNormal", [controls.number(x.gain, 0)]),
        best: x.high === s.sub.high && x.low === s.sub.low
      }
    }) : null
  }
}

// ------------------------------------------------------------ copy

// All of it as text, one line per frequency: for a spreadsheet, or a report.
function chartText(state, values) {
  var c = chart(state, values)
  if (!c) return ""
  var s = state.tune.session
  var columns = [{ id: "target", db: c.target.db }].concat(c.series)
  s.results.forEach(function (r) {
    columns.push({ id: r.kind + (r.kind === "axis" ? " " + r.axis + " " + r.level : ""), db: r.db })
  })
  var head = ["# KEF Now, " + new Date(s.at).toISOString() + ", sweeps at " + s.level + " dB, volume " + s.volume + ", mic file " + (s.cal || "none"),
    "# first and last neutral sweep differ by " + s.moved + " dB; sub: " + JSON.stringify(s.sub)]
    .concat(s.results.map(function (r) { return "# " + r.kind + " " + JSON.stringify(r.levels) + " error " + r.rms }))
    .concat(["# target and the drawn curves are moved to the target's level and smoothed; the sweeps after them are as heard"])
  return head.concat([["Hz"].concat(columns.map(function (x) { return x.id })).join("\t")],
    curves.FREQS.map(function (f, k) {
      return [f.toFixed(1)].concat(columns.map(function (x) { return x.db[k] })).join("\t")
    })).join("\n") + "\n"
}

// ------------------------------------------------------------ the run

function runView(state) {
  var r = state.tune.run
  if (!r) return null
  var a = state.assumptions.values
  var seconds = (r.total - r.step) * (a.sweepSeconds + a.sweepTailSeconds + SWEEP_OVERHEAD_S)
  var sweeping = r.phase === "sweep" || r.phase === "verify"
  var part = r.parts[r.part]
  return {
    phase: r.phase,
    title: r.phase === "countdown" ? t("tune.phase.countdown")
      : t("tune.phase." + (r.phase === "sweep" && r.kind === "measure" ? "measure" : r.phase)),
    left: r.phase === "countdown" ? r.left : 0,
    detail: r.retry > 0 ? t("tune.retry", [r.retry]) : sweeping || (r.phase === "level" && part) ? whatText(part && part.what) : t("tune.hint." + r.phase),
    channel: sweeping || r.phase === "level" ? r.channel : "",
    volume: r.phase === "level" && r.volume >= 0 ? t("tune.volumeNow", [r.volume]) : null,
    fraction: r.total > 0 ? r.step / r.total : 0,
    timeLeft: r.phase !== "sweep" || r.total === 0 ? null : seconds < 90 ? t("tune.leftOne") : t("tune.left", [Math.round(seconds / 60)]),
    canSkip: r.phase === "countdown"
  }
}

// The picture of the run. It is asked for many times a second, so what does
// not change between two parts of a sweep keeps its object.
var kept = { heard: null, target: null, still: null }
function still(state) {
  var r = state.tune.run
  var wanted = session.target(state)
  var key = [state.settings.calibration.target, state.tune.ownTarget, state.assumptions]
  var same = kept.still && kept.heard === r.heard && kept.predicted === r.predicted && key.every(function (x, i) { return x === kept.target[i] })
  if (same) return kept.still
  var at = session.range(state)
  var target = drawnTarget(wanted)
  var bass = curves.span([1, state.assumptions.values.subFitHz.anchor[1]])
  function line(h) {
    var db = shift(curves.smooth(h.db, SMOOTH), curves.score(h.db, wanted.db, h.what.kind === "sub" ? curves.span(state.assumptions.values.subFitHz.anchor) : at, 6).offset - target.zero)
    return h.what.kind === "sub" ? db.slice(0, bass.to + 1) : db
  }
  var neutral = r.heard.filter(function (h) { return h.what.kind === "neutral" })[0]
  var out = {
    at: at, wanted: wanted, zero: target.zero,
    // Where the first whole sweep lay: the next one is drawn at that height.
    offset: neutral ? session.score(state, neutral.db, wanted.db).offset : null,
    target: { label: targetText(wanted.id, wanted.name), db: target.db },
    ghosts: r.heard.map(line),
    reference: neutral ? { label: t("tune.what.neutral"), db: line(neutral) } : null,
    predicted: r.predicted ? { label: t("chart.predicted"), db: line({ what: {}, db: r.predicted }) } : null
  }
  kept = { heard: r.heard, predicted: r.predicted, target: key, still: out }
  return out
}

function liveView(state) {
  var r = state.tune.run
  if (!state.eq.open || !r) return { on: false }
  var s = still(state)
  var line = r.line
  var offset = s.offset
  if (line && line.db.length > 0) {
    if (offset === null && r.last) offset = session.score(state, r.last.concat(r.last.length < curves.POINTS ? s.wanted.db.slice(r.last.length).map(function () { return r.last[r.last.length - 1] }) : []), s.wanted.db).offset
    // Nothing to go by yet: around the target.
    if (offset === null) offset = line.db.reduce(function (sum, v, k) { return sum + s.wanted.db[k] - v }, 0) / line.db.length
  }
  // One speaker is about 3 dB under the two together.
  if (s.offset !== null && line && line.channel !== "both") offset += 3
  return {
    on: true,
    target: s.target, ghosts: s.ghosts, reference: s.reference,
    predicted: r.phase === "verify" ? s.predicted : null,
    // One scale for the whole run, so nothing jumps.
    y: { from: -20, to: 20, step: 10 }, fit: { from: s.at.from, to: s.at.to },
    line: line && line.db.length > 0 ? shift(line.db, offset - s.zero) : [],
    channel: line ? line.channel : "",
    parts: r.parts.map(function (p, i) {
      return { label: whatText(p.what), sub: p.what.kind === "sub", done: p.done, on: i === r.part && r.phase !== "countdown", rms: p.rms === null ? "" : db1(p.rms) }
    })
  }
}

// The errors with a text of their own; true: it has the details in it.
var ERRORS = { notMeasurement: true, write: true,
  noNumpy: false, noTools: true, noMic: false, noOutput: false, noDevice: true, offline: false, input: true, muted: false,
  pcMuted: true, playing: true, rerouted: false, eq: true, silent: false, clipped: false, notHeard: false, noRight: false, quiet: false,
  subSilent: false, subUp: true, subDown: true, noisy: false, volume: false, pcVolume: false,
  volumeSet: true, rate: true, record: true, play: true, timeout: false, cancelled: false, file: true
}
function errorText(e) {
  if (!e) return null
  // With the automatic volume there is nothing for the user to turn up.
  if ((e.error === "quiet" || e.error === "notHeard") && typeof e.volume === "number") return t("tune.error." + e.error + "At", [e.volume])
  if (!has(ERRORS, e.error)) return t("tune.error.other", [e.error + (e.text ? ": " + e.text : "")])
  return t("tune.error." + e.error, ERRORS[e.error] ? [e.text] : [])
}

// ------------------------------------------------------------ the setup

// A dropdown of devices: found by name first, then every one.
function deviceOptions(list, chosen) {
  var auto = list.filter(function (d) { return d.match })[0]
  var out = [{ value: "", label: auto ? t("tune.autoNamed", [auto.label]) : t("tune.autoNone") }]
  list.forEach(function (d) { out.push({ value: d.name, label: plain(d.label) }) })
  if (chosen !== "" && !list.some(function (d) { return d.name === chosen })) out.push({ value: chosen, label: t("tune.gone", [chosen]) })
  return out
}

// What stands between music and the speaker: sweeps go around it, so what is
// heard later is not what was measured. filters: seen on the way to the chosen
// output (sure); effects: apps that are on and could be (likely).
function filtersView(devices, chosen) {
  var out = devices.sinks.filter(function (d) { return chosen !== "" ? d.name === chosen : d.match })[0]
  var sure = out && Array.isArray(out.filters) ? out.filters.map(String) : []
  var likely = devices.effects.filter(function (name) { return sure.indexOf(name) < 0 })
  if (sure.length > 0) return t("tune.filterOn", [sure.join(", ")])
  return likely.length > 0 ? t("tune.filterRunning", [likely.join(", ")]) : null
}

function volumeView(state) {
  var set = state.settings.calibration.volume
  var sp = state.speaker
  var limits = Model.limitRange(sp.maxVolume, state.settings.limitMin >= 0 ? state.settings.limitMin : null,
    state.settings.limitMax >= 0 ? state.settings.limitMax : null)
  function within(v) { return Math.max(limits.min, Math.min(v, limits.max)) }
  return {
    auto: set < 0, value: set < 0 ? within(sp.volume) : within(set), from: limits.min, to: limits.max,
    hint: set < 0 ? t("tune.volumeAutoHint", [plan.volumeCap(state.assumptions.values, state.settings.limitMax, sp.maxVolume)]) : t("tune.volumeHint")
  }
}

// How the last export or import went, or null.
function fileView(f) {
  if (!f || f.status === "busy") return null
  return { failed: f.status === "failed", text: f.status === "failed" ? errorText(f.error) : t(f.what === "export" ? "sweeps.exported" : "sweeps.imported", [f.path]) }
}

function tuneView(state, values, ready) {
  var u = state.tune
  var c = state.settings.calibration
  var s = u.session
  var info = u.cal.info
  var d = u.devices
  var best = s && s.best >= 0 ? s.results[s.best] : null
  var moved = s && s.moved > state.assumptions.values.movedWarnDb
  var hasSub = controls.subOn(values)
  return {
    run: runView(state),
    failure: errorText(u.failure),
    file: fileView(u.file),
    cancelled: !!u.failure && u.failure.error === "cancelled",
    canStart: ready && !u.run && !(d.status === "ok" && !d.numpy),
    mic: { value: c.mic, options: deviceOptions(d.sources, c.mic) },
    output: { value: c.output, options: deviceOptions(d.sinks, c.output) },
    looking: d.status === "looking",
    filters: filtersView(d, c.output),
    devicesError: d.error ? errorText(d.error) : d.status === "ok" && !d.numpy ? t("tune.error.noNumpy") : null,
    cal: {
      name: info ? String(info.name) : "", reading: u.cal.status === "reading",
      hint: info ? t(info.up ? "tune.pointUp" : "tune.pointAt") : t("tune.calHint"),
      error: errorText(u.cal.error)
    },
    target: {
      value: session.target(state).id,
      options: PRESETS.map(function (id) { return { value: id, label: t("target." + id) } })
        .concat(u.ownTarget ? [{ value: "file", label: t("target.file", [u.ownTarget.name]) }] : []),
      error: errorText(u.targetError)
    },
    sub: { shown: ready, on: hasSub && c.sub, hint: t(!hasSub ? "tune.subNone" : c.sub ? "tune.subHint" : "tune.subOff"), canChange: hasSub },
    volume: volumeView(state),
    measuredAt: s ? s.at : 0,
    result: best ? (best.kind === "before" || s.best === 0 ? t("tune.resultSame", [db1(best.rms)]) : t("tune.result", [db1(s.results[0].rms), db1(best.rms)])) : null,
    resultSub: best && s.sub ? t(s.sub.inverted ? "tune.resultSubInverted" : "tune.resultSub",
      [s.sub.high > 0 ? s.sub.high + " Hz" : t("tune.everything"), s.sub.low, controls.number(best.levels.sub === undefined ? s.sub.gain : best.levels.sub, 0)]) : null,
    fans: Object.assign({ settings: fansView.settingsView(state) }, fansView.lastView(state)),
    warning: moved ? t("tune.moved", [db1(s.moved)]) : null,
    canPutBack: ready && !u.run && !!s && !(fit.sameLevels(fit.levelsOf(values), fit.levelsOf(s.original)) && session.sameFixed(session.fixedOf(s.original), values))
  }
}

module.exports = { fileView: fileView,
  runView: runView, whatText: whatText, levelsTexts: levelsTexts,
  chart: chart, effects: effects, here: here, sweeps: sweeps, liveView: liveView, chartText: chartText, tuneView: tuneView,
  errorText: errorText, filtersView: filtersView, volumeView: volumeView, targetText: targetText, ERRORS: ERRORS
}
