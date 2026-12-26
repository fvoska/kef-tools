// Values that are guesses until someone tests them on the real speaker and
// mic. The defaults, with why each is a guess and how to tell, are in
// ../assumptions.json (bin/kef-now-measure reads the same file). The user's
// ~/.config/kef-now/assumptions.json is { "name": value } and overrides any
// of them while the plugin runs. Never use such a value as a bare constant.
var list = require("../assumptions.json")

var MAX_TEXT = 200

function defaults() {
  var out = {}
  for (var k in list) out[k] = list[k].value
  return out
}

function kind(v) {
  if (Array.isArray(v)) return "list"
  if (v === null) return "nothing"
  return typeof v === "object" ? "group" : typeof v
}

// The same kind as the default, all the way down. A group may leave keys out
// (the defaults stay); an empty default list takes any list.
function fits(v, model) {
  if (kind(v) !== kind(model)) return false
  if (typeof v === "number") return isFinite(v)
  if (typeof v === "string") return v !== "" && v.length <= MAX_TEXT
  if (Array.isArray(v)) return v.every(function (x) { return model.length === 0 || fits(x, model[0]) })
  if (kind(v) === "group") return Object.keys(v).every(function (k) { return k in model && fits(v[k], model[k]) })
  return true
}

// A group may leave keys out, all the way down: they stay as shipped.
function fill(v, model) {
  if (kind(model) !== "group") return v
  var out = {}
  for (var k in model) out[k] = k in v ? fill(v[k], model[k]) : model[k]
  return out
}

// The user's file → { values, changed: [name], problems: [text] }. A bad
// entry keeps its default and is named in problems; the rest still count.
function merge(text) {
  var out = { values: defaults(), changed: [], problems: [] }
  if (String(text || "").trim() === "") return out
  var user = null
  try { user = JSON.parse(text) } catch (e) { user = null }
  if (kind(user) !== "group") {
    out.problems.push("not a JSON object: ignored")
    return out
  }
  Object.keys(user).forEach(function (k) {
    if (!Object.prototype.hasOwnProperty.call(list, k)) out.problems.push(k.slice(0, 60) + ": no such name")
    else if (!fits(user[k], list[k].value)) out.problems.push(k + ": should look like " + JSON.stringify(list[k].value))
    else { out.values[k] = fill(user[k], list[k].value); out.changed.push(k) }
  })
  return out
}

module.exports = { defaults: defaults, merge: merge, list: list }
