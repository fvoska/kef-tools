// The ui slice: what the views show that is not a fact about a device.
var E = require("../events.js").E

function initial() { return { settingsOpen: false } }

function reduce(slice, event) {
  var open = slice.settingsOpen
  if (event.type === E.UI_SETTINGS_OPEN) open = true
  else if (event.type === E.UI_SETTINGS_CLOSE) open = false
  return open === slice.settingsOpen ? slice : { settingsOpen: open }
}

module.exports = { key: "ui", initial: initial, reduce: reduce }
