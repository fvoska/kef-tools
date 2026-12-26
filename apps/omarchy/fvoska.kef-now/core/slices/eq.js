// The EQ slice: the speaker's EQ block as it last gave it, and the user's
// changes that are not on the speaker yet (pending; they show at once). A
// write that fails drops its changes, so the window shows the speaker's EQ.
// writes counts finished writes: a read asked for before a write finished is
// older than it and changes nothing.
var E = require("../events.js").E
var profile = require("../eq/profile.js")
var controls = require("../eq/controls.js")

function initial() {
  return {
    open: false,
    asked: false,                                 // a command asked for the EQ, the window can be closed
    status: "idle", detail: "",                   // status: idle | loading | ready | missing | failed
    model: "",                                    // settings:/kef/host/modelName: KEF's sub presets differ by speaker
    profile: null, ranges: {}, base: null,        // base: the values from when the window opened (or the first command)
    baseRaw: null,                                // base's whole block: which KEF Connect profile it was
    inputs: null,                                 // the profile of each input: [{ input, raw, values }]; null: not read
    noInputs: false,                              // the speaker does not keep them
    copying: false, copyError: "",                // the EQ on its way to the other inputs (effects/eq-inputs.js)
    load: null,                                   // { raw, values }: a whole profile on its way to the speaker
    baseKey: "",                                  // the speaker and input base is of
    pending: {}, writing: false, writes: 0, error: ""
  }
}

function set(slice, patch) { return Object.assign({}, slice, patch) }

function ranges(state) { return Object.assign({}, state.assumptions.values.eqRanges, state.eq.ranges) }

// The values the window shows.
function shown(slice) {
  return slice.profile ? Object.assign({}, slice.profile.values, slice.load ? slice.load.values : null, slice.pending) : {}
}

// Pending without what was just written; a value changed again since stays.
function without(pending, written) {
  var out = {}
  for (var k in pending) if (pending[k] !== written[k]) out[k] = pending[k]
  return out
}

function reduce(slice, event, state) {
  switch (event.type) {
  case E.UI_EQ_OPEN:
    return slice.open ? slice : set(slice, { open: true, base: null, error: "" })
  case E.UI_EQ_CLOSE:
    return slice.open ? set(slice, { open: false }) : slice
  case E.UI_EQ_ASK:
    return slice.asked ? slice : set(slice, { asked: true, error: "" })
  case E.EQ_ASK_ENDED:
    return slice.asked ? set(slice, { asked: false }) : slice
  case E.EQ_LOADING:
    return set(slice, { status: "loading", detail: "", base: event.key === slice.baseKey ? slice.base : null, baseKey: event.key, pending: {}, error: "",
      load: null, inputs: null, noInputs: false, copyError: "" })
  case E.EQ_READ:
    if (event.writes !== undefined && event.writes !== slice.writes) return slice
    return set(slice, {
      status: "ready", detail: "", profile: event.profile, base: slice.base || event.profile.values,
      baseRaw: slice.base ? slice.baseRaw : event.profile.raw
    })
  case E.EQ_INPUTS:
    // One missed read is no news.
    if (event.list === null && slice.inputs !== null) return slice
    return set(slice, { inputs: event.list, noInputs: event.list === null })
  case E.EQ_READ_FAILED:
    // One missed poll is no news: the connection has its own status.
    if (slice.status === "ready") return slice
    return set(slice, { status: event.missing ? "missing" : "failed", detail: String(event.text || "").slice(0, 200) })
  case E.EQ_RANGES:
    return set(slice, { ranges: event.ranges, model: event.model || "" })
  case E.UI_EQ_SET:
    if (!slice.profile || (state.tune && state.tune.run)) return slice
    var wanted = event.byHand ? controls.follow(event.values, shown(slice), slice.model) : event.values
    var patch = controls.clean(wanted, slice.profile.values, ranges(state))
    return Object.keys(patch).length === 0 ? slice : set(slice, { pending: set(slice.pending, patch), error: "" })
  case E.UI_SETTINGS_CHANGED:
    if (!event.patch || event.patch.sameEq !== true) return slice
    // Switched on: it begins at once.
    return slice.profile && slice.profile.version === 2 ? set(slice, { copying: true, copyError: "" }) : slice
  case E.UI_EQ_SAME:
    return slice.profile && slice.profile.version === 2 ? set(slice, { copying: true, copyError: "" }) : slice
  case E.EQ_COPYING:
    return set(slice, { copying: true, copyError: "" })
  case E.EQ_COPIED:
    return set(slice, { copying: false, copyError: event.ok ? "" : String(event.text || "failed").slice(0, 200) })
  case E.UI_EQ_LOAD:
    var whole = slice.profile && slice.profile.version === 2 && !(state.tune && state.tune.run)
      ? profile.decode(profile.replace(slice.profile, event.raw)) : null
    return whole ? set(slice, { load: { raw: whole.raw, values: whole.values }, pending: {}, error: "" }) : slice
  case E.EQ_WRITING:
    return set(slice, { writing: true })
  case E.EQ_WRITTEN:
    return set(slice, {
      writing: false, writes: slice.writes + 1, pending: without(slice.pending, event.values),
      load: event.load && event.load === slice.load ? null : slice.load,
      profile: event.profile || slice.profile, error: event.ok ? "" : String(event.text || "failed").slice(0, 200)
    })
  }
  return slice
}

// What the Reset button changes: values, or null when another KEF Connect
// profile is on than at first; then all of it goes back (baseRaw).
function resetPatch(slice) {
  if (!slice.base || !slice.profile) return {}
  if (!profile.sameProfile(slice.load ? slice.load.raw : slice.profile.raw, slice.baseRaw)) return null
  return profile.diff(shown(slice), slice.base)
}
function canReset(slice) {
  var patch = resetPatch(slice)
  return patch === null || Object.keys(patch).length > 0
}

// Rows without a name are one entry only while their settings are the same.
function isOne(a, b) {
  return profile.shared(a.raw, b.raw) || (profile.sameProfile(a.raw, b.raw) && Object.keys(profile.diff(a.values, b.values)).length === 0)
}

// The KEF Connect profiles on the speaker, the one that is on first:
// [{ id, name, inputs, raw, values, active }]. The speaker saves the EQ that is
// on into its input, and into every input with the same profile, only when the
// input is changed: until then those have what is on.
function speakerProfiles(slice, source) {
  if (!slice.profile || slice.inputs === null) return []
  var live = slice.profile
  var out = [{ raw: live.raw, values: live.values, inputs: [], active: true }]
  slice.inputs.forEach(function (x) {
    var mine = x.input === source ? out[0] : out.filter(function (p) { return isOne(p, x) })[0]
    if (mine) mine.inputs.push(x.input)
    else out.push({ raw: x.raw, values: x.values, inputs: [x.input], active: false })
  })
  return out.map(function (p) { return Object.assign(profile.who(p.raw), p) })
}

// The inputs that have another EQ than the one that is on.
function others(slice, source) {
  return speakerProfiles(slice, source).filter(function (p) {
    return !p.active && Object.keys(profile.diff(slice.profile.values, p.values)).length > 0
  }).reduce(function (all, p) { return all.concat(p.inputs) }, [])
}

module.exports = { key: "eq", initial: initial, reduce: reduce, ranges: ranges, shown: shown, resetPatch: resetPatch, canReset: canReset,
  speakerProfiles: speakerProfiles, others: others }
