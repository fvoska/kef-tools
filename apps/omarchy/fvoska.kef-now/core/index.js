// Bundle entry (tools/bundle.mjs): what QML sees as KefCore.
// Later tasks add the selectors.
var Rx = require("rxjs")
var timers = require("./timers.js")
var Model = require("../Model.js")
var E = require("./events.js").E
var reducer = require("./reducer.js")
var createStore = require("./store.js").createStore

module.exports = {
  createStore: createStore, E: E, reduce: reducer.reduce, initialState: reducer.initialState,
  installTimers: timers.installTimers, Model: Model, Rx: Rx
}
