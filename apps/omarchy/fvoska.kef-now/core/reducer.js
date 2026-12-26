// The whole state is one object; each slice owns one key of it. To add a
// slice, add it to `slices`: { key, initial() → value, reduce(value, event, state) → value }.
// A slice returns its old value when the event changes nothing.
var slices = [
  require("./slices/settings.js"),
  require("./slices/speaker.js"),
  require("./slices/cliamp.js"),
  require("./slices/mass.js"),
  require("./slices/roon.js"),
  require("./slices/sender.js"),
  require("./slices/cover.js"),
  require("./slices/assumptions.js"),
  require("./slices/eq.js"),
  require("./slices/tune.js"),
  require("./slices/fans.js"),
  require("./slices/profiles.js"),
  require("./slices/ui.js")
]

function initialState() {
  var state = {}
  slices.forEach(function (s) { state[s.key] = s.initial() })
  return state
}

// Pure. Returns the same object when no slice changed.
function reduce(state, event) {
  var next = null
  slices.forEach(function (s) {
    var value = s.reduce(state[s.key], event, state)
    if (value !== state[s.key]) {
      if (!next) next = Object.assign({}, state)
      next[s.key] = value
    }
  })
  return next || state
}

module.exports = { initialState: initialState, reduce: reduce, slices: slices }
