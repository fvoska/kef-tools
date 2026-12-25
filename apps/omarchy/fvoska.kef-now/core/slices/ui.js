// The ui slice: what the views show that is not a fact about a device.
// mediaService: roon-mpris.service is installed, so the Settings window shows
// its zone (effects/media-service.js).
var E = require("../events.js").E

function initial() { return { settingsOpen: false, mediaService: false } }

function reduce(slice, event) {
  var open = slice.settingsOpen
  var service = slice.mediaService
  if (event.type === E.UI_SETTINGS_OPEN) open = true
  else if (event.type === E.UI_SETTINGS_CLOSE) open = false
  else if (event.type === E.MEDIA_SERVICE_READ) service = event.enabled === true
  return open === slice.settingsOpen && service === slice.mediaService ? slice : { settingsOpen: open, mediaService: service }
}

module.exports = { key: "ui", initial: initial, reduce: reduce }
