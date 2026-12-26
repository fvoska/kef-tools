// The assumptions slice: the values in use (core/assumptions.js), which of
// them the user's file changed, and what was wrong with that file.
var E = require("../events.js").E
var assumptions = require("../assumptions.js")

function initial() { return assumptions.merge("") }

function reduce(slice, event) {
  if (event.type !== E.ASSUMPTIONS_READ) return slice
  var next = assumptions.merge(event.text)
  return JSON.stringify(next) === JSON.stringify(slice) ? slice : next
}

module.exports = { key: "assumptions", initial: initial, reduce: reduce }
