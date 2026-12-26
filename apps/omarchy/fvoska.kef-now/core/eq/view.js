// What the EQ window shows. Closed, it is only { open: false }: the curves
// are not worked out for nobody.
var controls = require("./controls.js")
var profile = require("./profile.js")
var eqSlice = require("../slices/eq.js")
var tuneView = require("../tune/view.js")

function t(key, args) { return { key: key, args: args || [] } }

function statusText(state) {
  if (state.settings.host === "") return t("status.noSpeaker")
  if (state.speaker.connection !== "connected") return t(state.speaker.connection === "reconnecting" ? "status.reconnecting" : "status.connecting")
  switch (state.eq.status) {
  case "missing": return t("eq.missing", [state.eq.detail])
  case "failed": return t("eq.failed", [state.eq.detail])
  case "ready": return state.eq.error !== "" ? t("eq.writeFailed", [state.eq.error]) : null
  }
  return t("eq.loading")
}

function profileRow(p, values) {
  return {
    id: p.id, name: p.name, at: p.at,
    detail: p.rms ? t("profile.detail", [p.rms.before.toFixed(1), p.rms.after.toFixed(1), p.target ? tuneView.targetText(p.target.id, p.target.name) : t("target.flat")])
      : t("profile.byHand"),
    active: Object.keys(profile.diff(values, p.values)).length === 0
  }
}

// The curves are worked out again only when something they depend on changed:
// the state changes every second while music plays.
var last = { deps: [], curves: null }
function curvesOf(state, values) {
  var deps = [state.tune.session, state.tune.ownTarget, state.settings.calibration.target, state.assumptions, state.tune.selected, JSON.stringify(values)]
  if (last.curves === null || deps.some(function (d, i) { return d !== last.deps[i] })) {
    last = { deps: deps, curves: {
      chart: tuneView.chart(state, values), effects: tuneView.effects(state, controls.subOn(values)), sweeps: tuneView.sweeps(state, values)
    } }
  }
  return last.curves
}

// During a run the window shows the run, not the last measurement.
var NOTHING = { chart: null, effects: [], sweeps: { rows: [], chosen: null, sub: null } }

// Each control with what it does: usually, and in this room at its level.
function explained(state, values, groups) {
  return groups.map(function (g) {
    return { group: g.group, rows: g.rows.map(function (r) {
      return Object.assign({ about: t("eq.about." + r.id), here: tuneView.here(state, values, r.id) }, r)
    }) }
  })
}

function eqView(state) {
  if (!state.eq.open) return { open: false }
  var ready = state.speaker.connection === "connected" && state.eq.profile !== null && state.eq.status === "ready"
  var values = eqSlice.shown(state.eq)
  var running = state.tune.run !== null
  var c = running ? NOTHING : curvesOf(state, values)
  return {
    open: true,
    name: state.speaker.deviceName || state.settings.host,
    ready: ready,
    statusText: running ? null : statusText(state),
    problem: state.eq.error !== "" || state.eq.status === "missing" || state.eq.status === "failed",
    // During a run the controls would show test settings.
    groups: ready && !running ? explained(state, values, controls.rows(values, eqSlice.ranges(state), null)) : [],
    canReset: ready && !running && Object.keys(eqSlice.resetPatch(state.eq)).length > 0,
    tune: tuneView.tuneView(state, values, ready),
    chart: c.chart,
    effects: c.effects,
    sweeps: c.sweeps,
    profiles: state.profiles.list.map(function (p) { return profileRow(p, values) }),
    profilesDamaged: state.profiles.damaged
  }
}

module.exports = { eqView: eqView, liveView: tuneView.liveView }
