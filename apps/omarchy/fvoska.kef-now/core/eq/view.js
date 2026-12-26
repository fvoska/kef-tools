// What the EQ window shows. Closed, it is only { open: false }: the curves
// are not worked out for nobody.
var controls = require("./controls.js")
var eqSlice = require("../slices/eq.js")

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

function eqView(state) {
  if (!state.eq.open) return { open: false }
  var ready = state.speaker.connection === "connected" && state.eq.status === "ready"
  return {
    open: true,
    name: state.speaker.deviceName || state.settings.host,
    ready: ready,
    statusText: statusText(state),
    problem: state.eq.error !== "" || state.eq.status === "missing" || state.eq.status === "failed",
    groups: ready ? controls.rows(eqSlice.shown(state.eq), eqSlice.ranges(state), null) : [],
    canReset: ready && Object.keys(eqSlice.resetPatch(state.eq)).length > 0
  }
}

module.exports = { eqView: eqView }
