// Bundle entry (tools/bundle.mjs): what QML sees as KefCore.
// Later tasks add createStore and the selectors.
var Rx = require("rxjs")
var timers = require("./timers.js")
var Model = require("../Model.js")

module.exports = { installTimers: timers.installTimers, Model: Model, Rx: Rx }
