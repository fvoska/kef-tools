// Event type names. Facts are past tense ("settings/read"); intents from the
// card, the Settings window or IPC are "ui/…". Payloads are listed per type.
var E = {
  SETTINGS_READ: "settings/read",             // { text } — settings.json as read
  SETTINGS_MISSING: "settings/missing",       // no settings.json yet
  SETTINGS_SAVED: "settings/saved",           // { ok, text } — text: what was written
  UI_SETTINGS_CHANGED: "ui/settingsChanged",  // { patch } — in the state's shape
  UI_LIMIT_EDITED: "ui/limitEdited",          // { which, value } — which: min | max; value -1 turns that limit off
  UI_SETTINGS_OPEN: "ui/settingsOpen",
  UI_SETTINGS_CLOSE: "ui/settingsClose",
  MEDIA_SERVICE_READ: "mediaService/read",    // { enabled } — roon-mpris.service, asked when the Settings window opens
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
  UI_VOLUME_SET: "ui/volumeSet",              // { value, withinLimits } — shown at once, written coalesced; withinLimits: the card slider, kept within the volume limits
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
  OSD_SHOWN: "osd/shown",                     // the effect gives the OSD the speaker's level now
  // Music Assistant (effects/mass.js). The token is in the state because the
  // requests need it; it is never in a view or a log line.
  MASS_TOKEN_LOADED: "mass/tokenLoaded",      // { token } — from the keyring (or moved into it); also after ui/massTokenSet
  UI_MASS_TOKEN_SET: "ui/massTokenSet",       // { token } — "" removes it from the keyring
  MASS_KEYRING_FAILED: "mass/keyringFailed",  // the keyring did not save or remove the token
  MASS_CHECKING: "mass/checking",
  MASS_IDLE: "mass/idle",                     // not set up (no URL or no token): nothing to show
  MASS_NO_PLAYER: "mass/noPlayer",            // no speaker host and no chosen player: nothing to match
  MASS_FOUND: "mass/found",                   // { players, player, queue, serverMs, at, check } — players/all as given; player: Model.massPickPlayer or null
  MASS_FAILED: "mass/failed",                 // { status, text, check } — players/all failed
  MASS_SEEK_SENT: "mass/seekSent",            // a seek went to Music Assistant: ask it again in 2500 ms
  UI_MASS_CHECK: "ui/massCheck",
  // Roon (effects/roon.js): bin/kef-now-roon runs while Roon is on.
  ROON_STARTING: "roon/starting",             // the helper was started
  ROON_STOPPED: "roon/stopped",               // the helper was stopped (Roon off)
  ROON_LINE: "roon/line",                     // { event, at } — one JSON line of the helper, parsed in QML; at: when read
  ROON_EXITED: "roon/exited",                 // { code }
  ROON_RESULT: "roon/result",                 // { id, ok, status } — the helper's answer to a roonSend command
  ROON_ZONE_PICKED: "roon/zonePicked",        // { at } — another zone is the speaker's: its position is taken again
  // Transport (effects/transport.js): to cliamp, the sender or the speaker.
  UI_PLAY_PAUSE: "ui/playPause",
  UI_NEXT: "ui/next",
  UI_PREVIOUS: "ui/previous",
  UI_SEEK: "ui/seek",                         // { ms }
  SENDER_HELD: "sender/held",                 // { sender } — the sender while the speaker plays; it stays through a pause
  SENDER_MUTE_SENT: "sender/muteSent",        // { muted } — the mute went to Roon or Music Assistant: shown at once
  SENDER_MUTE_FAILED: "sender/muteFailed",    // { muted } — that mute failed: the old mute shows again
  ROON_POSITION_SET: "roon/positionSet",      // { sec, at } — after a seek, so the bar does not snap back
  MASS_POSITION_SET: "mass/positionSet",      // { ms, at } — after a seek, so the bar does not snap back
  MASS_REFRESH_WANTED: "mass/refreshWanted",  // ask Music Assistant again now (before a transport command); no "checking" status
  HYPR_RELOADED: "hypr/reloaded",             // Hyprland read its config again: the key bindings are Omarchy's (effects/keys.js)
  // The cover (effects/cover.js): fetched once, for the bar and the card.
  COVER_LOADING: "cover/loading",             // { url } — a new cover is wanted
  COVER_LOADED: "cover/loaded",               // { url, file } — file is what the views show (file://...)
  COVER_FAILED: "cover/failed",               // { url, attempt } — attempt 1..3: a retry follows; 4: given up
  COVER_CLEARED: "cover/cleared",             // no cover is wanted
  ASSUMPTIONS_READ: "assumptions/read",       // { text } — the user's assumptions.json ("" if none)
  // The speaker's EQ (effects/eq.js). values: EQ fields by their v2 names.
  UI_EQ_OPEN: "ui/eqOpen",
  UI_EQ_CLOSE: "ui/eqClose",
  UI_EQ_ASK: "ui/eqAsk",                      // a command wants the EQ: it is read as with the window open, for a while
  EQ_ASK_ENDED: "eq/askEnded",
  UI_EQ_SET: "ui/eqSet",                      // { values, byHand } — shown at once, written coalesced; ignored while calibrating; byHand: one control, which can bring others with it (a sub preset)
  UI_EQ_LOAD: "ui/eqLoad",                    // { raw } — a whole KEF Connect profile for this input, with its name
  UI_EQ_SAME: "ui/eqSame",                    // copies the EQ that is on to the other inputs, now
  EQ_COPYING: "eq/copying",                   // { inputs } — that has begun
  EQ_COPIED: "eq/copied",                     // { ok, inputs, text }
  UI_EQ_RESET: "ui/eqReset",                  // back to the EQ from when the window opened
  EQ_LOADING: "eq/loading",                   // { key } — the speaker's address and input; the window opened, or another speaker or input: read it all again
  EQ_READ: "eq/read",                         // { profile, writes } — writes: eq.writes when it was asked for
  EQ_READ_FAILED: "eq/readFailed",            // { missing, status, text } — missing: the speaker answered, and has no EQ path we know
  EQ_INPUTS: "eq/inputs",                     // { list: [{ input, raw, values }] or null } — the profile of each input
  EQ_RANGES: "eq/ranges",                     // { ranges, model } — what the speaker says each control accepts, and its model
  EQ_WRITING: "eq/writing",                   // { values }
  EQ_WRITTEN: "eq/written",                   // { ok, values, profile, text } — profile: what the speaker has now (null: unknown)
  // Calibration (effects/tune.js runs it; effects/tune-files.js: files and devices).
  // answer: one JSON line of bin/kef-now-measure, { ok, … } or { ok: false, error, text }.
  TUNE_LOADED: "tune/loaded",                 // { text } — calibration.json ("" if none)
  UI_TUNE_DEVICES: "ui/tuneDevices",          // look for mics and outputs again
  TUNE_DEVICES: "tune/devices",               // { answer }
  UI_TUNE_CAL_FILE: "ui/tuneCalFile",         // { path } — "" removes it
  TUNE_CAL_FILE: "tune/calFile",              // { answer }
  UI_TUNE_TARGET_FILE: "ui/tuneTargetFile",   // { path }
  TUNE_TARGET_FILE: "tune/targetFile",        // { answer }
  UI_TUNE_CALIBRATE: "ui/tuneCalibrate",      // the whole chain, unattended
  UI_TUNE_MEASURE: "ui/tuneMeasure",          // sweep the EQ as it is now
  UI_TUNE_GO: "ui/tuneGo",                    // skip the countdown
  UI_TUNE_CANCEL: "ui/tuneCancel",
  UI_TUNE_PUT_BACK: "ui/tunePutBack",         // the calibrated settings go back to the user's own from before
  UI_TUNE_COPY: "ui/tuneCopy",                // the chart as text, to the clipboard
  TUNE_STARTED: "tune/started",               // { kind } — calibrate | measure
  TUNE_RESTORE: "tune/restore",               // { restore } — the user's EQ and volume to put back, { values, tests, volume }; null: nothing to put back
  TUNE_PROGRESS: "tune/progress",             // { run } — fields to change in tune.run
  TUNE_LIVE: "tune/live",                     // { channel, from, db } — what is heard while a sweep plays, part by part; from 0: a new sweep
  TUNE_HEARD: "tune/heard",                   // { what, db, rms } — one part of the run is done: its response
  UI_TUNE_SELECT: "ui/tuneSelect",            // { id } — a sweep to look at, by its place in the session's results
  UI_TUNE_DELETE: "ui/tuneDelete",            // { id } — one sweep, by its place in the results
  UI_TUNE_DELETE_ALL: "ui/tuneDeleteAll",     // the measurement and its recordings
  UI_TUNE_EXPORT: "ui/tuneExport",            // { path } — the measurement to a file
  UI_TUNE_IMPORT: "ui/tuneImport",            // { path } — from a file, in place of the one there is
  TUNE_FILE: "tune/file",                     // { what: export | import, answer, file } — how that went; file: what was read
  TUNE_SESSION: "tune/session",               // { session } — a new or longer measurement
  TUNE_ENDED: "tune/ended",                   // { failure, restored } — failure: null | { error, text, … }; restored: the user's EQ is back, or need not be
  // The PC's fans during a calibration (effects/fans.js, bin/kef-now-fans).
  FANS_LISTED: "fans/listed",                 // { answer } — { helper, fans: [{ id, connector, rpm }] }
  FANS_HELD: "fans/held",                     // { ids } — slowed down
  FANS_PROBLEM: "fans/problem",               // { error } — they are not; the calibration goes on
  FANS_RELEASED: "fans/released",             // { early } — on their way back; early: why before the end
  FANS_RESTORED: "fans/restored",             // { ok, slow, full } — slow, full: the ids that did not come back
  // Profiles (effects/profiles.js).
  PROFILES_READ: "profiles/read",             // { text } — eq-profiles.json ("" if none)
  PROFILE_ADDED: "profiles/added",            // { profile }
  UI_PROFILE_SAVE: "ui/profileSave",          // { name } — the EQ as it is now
  UI_PROFILE_APPLY: "ui/profileApply",        // { id }
  UI_PROFILE_COPY: "ui/profileCopy",          // { name, values } — keeps a KEF Connect profile in KEF Now
  UI_PROFILE_RENAME: "ui/profileRename",      // { id, name }
  UI_PROFILE_DELETE: "ui/profileDelete",      // { id }
  PROFILE_SEEN: "profiles/seen",              // { raw, at } — a KEF Connect profile the speaker had: remembered whole
  UI_PROFILE_FORGET: "ui/profileForget"       // { id } — its profileId
}

module.exports = { E: E }
