// Bundle entry (tools/bundle.mjs): what QML sees as KefCore.
var Rx = require("rxjs")
var timers = require("./timers.js")
var Model = require("../Model.js")
var E = require("./events.js").E
var reducer = require("./reducer.js")
var createStore = require("./store.js").createStore
var defaultEffects = require("./store.js").defaultEffects
var selectors = require("./selectors.js")
var validate = require("./validate.js")

module.exports = {
  createStore: createStore, defaultEffects: defaultEffects, E: E, reduce: reducer.reduce, initialState: reducer.initialState,
  installTimers: timers.installTimers, Model: Model, Rx: Rx, selectors: selectors, validate: validate,
  cli: require("./cli.js").run,
  FREQS: require("./tune/curves.js").FREQS
}
