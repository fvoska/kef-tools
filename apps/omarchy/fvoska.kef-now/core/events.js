// Event type names. Facts are past tense ("settings/read"); intents from the
// card, the Settings window or IPC are "ui/…". Payloads are listed per type.
var E = {
  SETTINGS_READ: "settings/read",             // { text } — settings.json as read
  SETTINGS_MISSING: "settings/missing",       // no settings.json yet
  SETTINGS_SAVED: "settings/saved",           // { ok }
  UI_SETTINGS_CHANGED: "ui/settingsChanged",  // { patch } — in the state's shape
  UI_SETTINGS_OPEN: "ui/settingsOpen",
  UI_SETTINGS_CLOSE: "ui/settingsClose",
  LOG_LOADED: "log/loaded",                   // { text } — the log file of the last run, as read ("" if none)
  LOG_LINE: "log/line",                       // { level, text } — level: info | warn | error
  LOG_SAVED: "log/saved",                     // { ok }
  UI_OPEN_LOG: "ui/openLog",
  UI_COPY_LOG: "ui/copyLog"
}

module.exports = { E: E }
