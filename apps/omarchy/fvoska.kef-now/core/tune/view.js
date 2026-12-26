// What the EQ window shows of calibration: the chart, the run, the result.
var curves = require("./curves.js")
var fit = require("./fit.js")
var session = require("./session.js")
var controls = require("../eq/controls.js")

var PRESETS = ["harman", "bk", "flat"]
var SMOOTH = 6              // the drawn curves: 1/6 octave
var SWEEP_OVERHEAD_S = 1.6  // starting the helper, the players and the EQ, per sweep

function t(key, args) { return { key: key, args: args || [] } }
function plain(text) { return { text: String(text) } }
function db1(v) { return (Math.round(v * 10) / 10).toFixed(1) }
function shift(c, by) { return c.map(function (v) { return Math.round((v + by) * 100) / 100 }) }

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

// The EQ `values` in the room: { series, target, y, fit, before, now, dips }, or null
// without a measurement. Curves are moved to the target's level: only the
// shape counts.
function chart(state, values) {
  var s = state.tune.session
  if (!s) return null
  var at = session.range(state)
  var wanted = session.target(state)
  var middle = curves.span([500, 2000])
  var zero = 0
  for (var k = middle.from; k <= middle.to; k++) zero += wanted.db[k] / (middle.to - middle.from + 1)
  var target = shift(wanted.db, -zero)

  var position = s.positions[0]
  var known = Object.keys(position.effects).length > 0
  var fixed = session.sameFixed(s, values)
  var result = session.resultFor(s, values)
  var levels = fit.levelsOf(values)
  var predicted = result ? result.predicted : known && fixed ? fit.predict(position, levels) : null
  var before = session.beforeOf(s)

  function line(id, label, db) {
    var score = session.score(state, db, wanted.db)
    return { id: id, label: label, db: shift(curves.smooth(db, SMOOTH), score.offset - zero), rms: score.rms }
  }
  var old = line("before", t(result && result.kind === "before" ? "chart.now" : "chart.before"), before)
  var series = [old]
  var now = null
  // In drawing order: what was measured lies over what was predicted.
  if (predicted && !(result && result.db === before)) series.push(now = line("predicted", t("chart.predicted"), predicted))
  if (result && result.db !== before) series.push(now = line("measured", t("chart.measured"), result.db))
  var latest = now || (result ? old : null)
  return {
    target: { label: targetText(wanted.id, wanted.name), db: target },
    series: series,
    y: axis([target].concat(series.map(function (x) { return x.db })), at, 10),
    fit: { from: at.from, to: at.to },
    before: Math.round(old.rms * 10) / 10,
    now: now ? { rms: Math.round(now.rms * 10) / 10, measured: now.id === "measured" } : null,
    dips: latest ? curves.dips(result ? result.db : predicted, wanted.db, at, state.assumptions.values.fitDipCapDb, 3) : [],
    // How far the last prediction was off; null without both.
    miss: result && result.predicted ? Math.round(curves.distance(result.db, result.predicted, at) * 10) / 10 : null,
    fixedChanged: !fixed
  }
}

// One small chart per setting: what each swept level adds.
function effects(state) {
  var s = state.tune.session
  if (!s) return []
  var at = session.range(state)
  var list = []
  for (var name in s.positions[0].effects) {
    list.push({ id: name, label: t("eq." + name), series: s.positions[0].effects[name].map(function (e, i) {
      return { id: "level" + (i + 1), db: shift(curves.smooth(e.db, SMOOTH), 0),
        label: typeof e.level === "number" ? plain(controls.number(e.level, 1) + " dB") : controls.choiceKey("bassExtension", e.level) }
    }) })
  }
  var y = axis([].concat.apply([], list.map(function (x) { return x.series.map(function (y) { return y.db }) })), at, 5)
  return list.map(function (x) { return Object.assign({ y: y, fit: { from: at.from, to: at.to } }, x) })
}

// The chart as text, one line per frequency: for a spreadsheet, or a report.
function chartText(state, values) {
  var c = chart(state, values)
  if (!c) return ""
  var s = state.tune.session
  var columns = [{ id: "target", db: c.target.db }].concat(c.series)
  effects(state).forEach(function (e) {
    e.series.forEach(function (x, i) { columns.push({ id: e.id + " " + s.positions[0].effects[e.id][i].level, db: x.db }) })
  })
  var head = ["# KEF Now, " + new Date(s.at).toISOString() + ", sweeps at " + s.level + " dB, volume " + s.volume + ", mic file " + (s.cal || "none"),
    "# first and last neutral sweep differ by " + s.moved + " dB; results: " + s.results.map(function (r) {
      return r.kind + " " + JSON.stringify(r.levels) + " " + r.rms }).join("; ")]
  return head.concat([["Hz"].concat(columns.map(function (x) { return x.id })).join("\t")],
    curves.FREQS.map(function (f, k) {
      return [f.toFixed(1)].concat(columns.map(function (x) { return x.db[k] })).join("\t")
    })).join("\n") + "\n"
}

// ------------------------------------------------------------ the run

function whatText(what) {
  if (!what) return null
  if (what.kind !== "axis") return t("tune.what." + what.kind)
  return t("tune.what.axis", [t("eq." + what.axis),
    typeof what.level === "number" ? plain(controls.number(what.level, 1) + " dB") : controls.choiceKey("bassExtension", what.level)])
}

function runView(state) {
  var r = state.tune.run
  if (!r) return null
  var a = state.assumptions.values
  var seconds = (r.total - r.step) * (a.sweepSeconds + a.sweepTailSeconds + SWEEP_OVERHEAD_S)
  var sweeping = r.phase === "sweep" || r.phase === "verify"
  return {
    phase: r.phase,
    title: r.phase === "countdown" ? t("tune.phase.countdown", [r.left])
      : t("tune.phase." + (r.phase === "sweep" && r.kind === "measure" ? "measure" : r.phase)),
    detail: r.retry > 0 ? t("tune.retry", [r.retry]) : sweeping ? whatText(r.what) : t("tune.hint." + r.phase),
    channel: sweeping ? t("tune.channel." + r.channel) : null,
    fraction: sweeping && r.total > 0 ? r.step / r.total : 0,
    left: r.phase !== "sweep" || r.total === 0 ? null : seconds < 90 ? t("tune.leftOne") : t("tune.left", [Math.round(seconds / 60)]),
    canSkip: r.phase === "countdown"
  }
}

// The errors with a text of their own; true: it has the details in it.
var ERRORS = {
  noNumpy: false, noTools: true, noMic: false, noOutput: false, noDevice: true, offline: false, input: true, muted: false,
  eq: true, silent: false, clipped: false, notHeard: false, noRight: false, quiet: false, noisy: false, volume: false,
  rate: true, record: true, play: true, timeout: false, cancelled: false, file: true
}
function errorText(e) {
  if (!e) return null
  if (!(e.error in ERRORS)) return t("tune.error.other", [e.error + (e.text ? ": " + e.text : "")])
  return t("tune.error." + e.error, ERRORS[e.error] ? [e.text] : [])
}

function targetText(id, name) { return id === "file" ? t("target.file", [name]) : t("target." + id) }

// ------------------------------------------------------------ the setup

// A dropdown of devices: found by name first, then every one.
function deviceOptions(list, chosen) {
  var auto = list.filter(function (d) { return d.match })[0]
  var out = [{ value: "", label: auto ? t("tune.autoNamed", [auto.label]) : t("tune.autoNone") }]
  list.forEach(function (d) { out.push({ value: d.name, label: plain(d.label) }) })
  if (chosen !== "" && !list.some(function (d) { return d.name === chosen })) out.push({ value: chosen, label: t("tune.gone", [chosen]) })
  return out
}

function tuneView(state, values, ready) {
  var u = state.tune
  var c = state.settings.calibration
  var s = u.session
  var info = u.cal.info
  var d = u.devices
  var best = s && s.best >= 0 ? s.results[s.best] : null
  var moved = s && s.moved > state.assumptions.values.movedWarnDb
  return {
    run: runView(state),
    failure: errorText(u.failure),
    cancelled: !!u.failure && u.failure.error === "cancelled",
    canStart: ready && !u.run && !(d.status === "ok" && !d.numpy),
    mic: { value: c.mic, options: deviceOptions(d.sources, c.mic) },
    output: { value: c.output, options: deviceOptions(d.sinks, c.output) },
    looking: d.status === "looking",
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
    measuredAt: s ? s.at : 0,
    result: best ? (best.kind === "before" ? t("tune.resultSame", [db1(best.rms)]) : t("tune.result", [db1(s.results[0].rms), db1(best.rms)])) : null,
    warning: moved ? t("tune.moved", [db1(s.moved)]) : null,
    canPutBack: ready && !u.run && !!s && !fit.sameLevels(fit.levelsOf(values), fit.levelsOf(s.original))
  }
}

module.exports = { chart: chart, effects: effects, chartText: chartText, tuneView: tuneView, errorText: errorText,
  targetText: targetText, ERRORS: ERRORS }
