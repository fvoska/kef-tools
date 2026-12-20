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
  UI_COPY_LOG: "ui/copyLog",
  // The speaker connection. Every reply carries the generation of the
  // connection it belongs to; the reducer drops replies of an older one.
  SPEAKER_CONNECTING: "speaker/connecting",   // { generation } — a host is set: a new connection starts
  SPEAKER_IDLE: "speaker/idle",               // { generation } — no host: no connection
  SPEAKER_SUBSCRIBED: "speaker/subscribed",   // { generation, queueId }
  SPEAKER_LOST: "speaker/lost",               // { generation, reason, stage, text } — stage: subscribe | poll
  SPEAKER_POLLED: "speaker/polled",           // { generation, items: [{ path, value }], at } — at most 200 items
  SPEAKER_READ: "speaker/read",               // { generation, path, value, at } — a getData reply
  SPEAKER_READ_FAILED: "speaker/readFailed",  // { generation, path, status, text }
  // Writes to the speaker (effects/writes.js). writeSent and writeDone carry
  // the generation of the connection they were sent on, as replies do.
  UI_VOLUME_SET: "ui/volumeSet",              // { value } — shown at once, written coalesced
  UI_VOLUME_STEP: "ui/volumeStep",            // { direction } — "up" | "down"; shows the OSD
  UI_MUTE_TOGGLE: "ui/muteToggle",            // { osd } — osd: true also shows the OSD (hotkey)
  UI_POWER: "ui/power",
  UI_SOURCE_SELECT: "ui/sourceSelect",        // { raw }
  SPEAKER_WRITE_SENT: "speaker/writeSent",    // { generation, path, roles, value, trackEcho, at }
  SPEAKER_WRITE_DONE: "speaker/writeDone",    // { generation, path, roles, value, trackEcho, ok, status, text }
  SPEAKER_VOLUME_REVERTED: "speaker/volumeReverted", // { generation, value } — read after a failed volume write; no echo check
  SPEAKER_SOURCE_COOLDOWN_ENDED: "speaker/sourceCooldownEnded",
  CLIAMP_CHANGED: "cliamp/changed",           // { snapshot } — the best cliamp MPRIS player, built in QML; present:false when none
  CLIAMP_STATION: "cliamp/station",           // { name } — the radio station of the track ("" if none)
  OSD_SHOWN: "osd/shown"                      // the effect gives the OSD the speaker's level now
}

module.exports = { E: E }
