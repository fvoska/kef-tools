// What the windows say about the PC's fans (slices/fans.js).
function t(key, args) { return { key: key, args: args || [] } }

var PROBLEMS = ["missing", "refused", "none", "noTemperature", "hot", "time"]

function connector(id) { return id.split(":")[1] || id }
function names(state, ids) {
  return ids.map(function (id) {
    var c = state.settings.fans.chosen[id]
    return c && c.name !== "" ? c.name : "#" + connector(id)
  }).join(", ")
}

// Did they not come back? → a text, or null.
function notBack(state, back) {
  if (!back || back.ok) return null
  var late = back.slow.concat(back.full)
  return late.length > 0 ? t("fans.notBack", [names(state, late)]) : t("fans.unknown")
}

// The desktop notification after a calibration.
function notice(state, back) {
  return { title: notBack(state, back) || t("fans.backTitle"), body: t("fans.notice") }
}

function problemText(error) { return PROBLEMS.indexOf(error) >= 0 ? t("fans.problem." + error) : t("fans.problem.other", [error]) }

// Under a calibration's result: { note, problem }, texts or null.
function lastView(state) {
  var last = state.fans.last
  if (!last) return { note: null, problem: null }
  var why = last.problem || last.early
  return {
    note: last.held.length > 0 ? t("fans.notice") : null,
    problem: notBack(state, last.back) || (why !== "" ? problemText(why) : null)
  }
}

// The settings, in the Calibrate tab. A chosen fan that stands still now stays in the list.
function settingsView(state) {
  var f = state.fans
  var chosen = state.settings.fans.chosen
  var rows = f.list.map(function (x) { return { id: x.id, rpm: x.rpm } })
  Object.keys(chosen).forEach(function (id) {
    if (!rows.some(function (r) { return r.id === id })) rows.push({ id: id, rpm: null })
  })
  rows.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0 })
  return {
    shown: f.helper !== "" && (rows.length > 0 || f.helper === "missing"),
    quiet: state.settings.fans.quiet,
    helperText: f.helper === "missing" ? t("fans.install") : f.helper === "old" ? t("fans.reinstall") : null,
    rows: rows.map(function (r) {
      var c = chosen[r.id] || { name: "", mode: "keep", percent: 30 }
      return {
        id: r.id, label: t("fans.connector", [connector(r.id)]), speed: r.rpm === null ? t("fans.still") : t("fans.rpm", [r.rpm]),
        name: c.name, mode: c.mode, percent: c.percent
      }
    })
  }
}

module.exports = { notice: notice, lastView: lastView, settingsView: settingsView, PROBLEMS: PROBLEMS }
