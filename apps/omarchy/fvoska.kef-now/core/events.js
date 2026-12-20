// Event type names. Facts are past tense ("settings/read"); intents from the
// card, the Settings window or IPC are "ui/…". Payloads are listed per type.
var E = {
  SETTINGS_READ: "settings/read",             // { text } — settings.json as read
  SETTINGS_MISSING: "settings/missing",       // no settings.json yet
  SETTINGS_SAVED: "settings/saved",           // { ok }
  UI_SETTINGS_CHANGED: "ui/settingsChanged",  // { patch } — in the state's shape
  UI_SETTINGS_OPEN: "ui/settingsOpen",
  UI_SETTINGS_CLOSE: "ui/settingsClose"
}

module.exports = { E: E }
