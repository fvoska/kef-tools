// The rules for the settings a person types: the Settings window checks its
// drafts with these, and the settings slice applies the same ones to the file
// and to every patch. Each gives the value to keep (trimmed; "" for empty),
// or null when the value is not valid.
var Model = require("../Model.js")

function host(v) {
  if (typeof v !== "string") return null
  var h = v.trim()
  return h === "" || Model.isValidHost(h) ? h : null
}

function massUrl(v) {
  if (typeof v !== "string") return null
  var u = v.trim().replace(/\/+$/, "")
  return u === "" || Model.isMassUrl(u) ? u : null
}

function roonAddress(v) {
  if (typeof v !== "string") return null
  var a = v.trim()
  return a === "" || Model.isRoonAddress(a) ? a : null
}

module.exports = { host: host, massUrl: massUrl, roonAddress: roonAddress }
