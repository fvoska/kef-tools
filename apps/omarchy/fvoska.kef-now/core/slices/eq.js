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
    baseKey: "",                                  // the speaker and input base is of
    pending: {}, writing: false, writes: 0, error: ""
  }
}

function set(slice, patch) { return Object.assign({}, slice, patch) }

function ranges(state) { return Object.assign({}, state.assumptions.values.eqRanges, state.eq.ranges) }

// The values the window shows.
function shown(slice) { return slice.profile ? Object.assign({}, slice.profile.values, slice.pending) : {} }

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
    return set(slice, { status: "loading", detail: "", base: event.key === slice.baseKey ? slice.base : null, baseKey: event.key, pending: {}, error: "" })
  case E.EQ_READ:
    if (event.writes !== undefined && event.writes !== slice.writes) return slice
    return set(slice, {
      status: "ready", detail: "", profile: event.profile, base: slice.base || event.profile.values
    })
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
  case E.EQ_WRITING:
    return set(slice, { writing: true })
  case E.EQ_WRITTEN:
    return set(slice, {
      writing: false, writes: slice.writes + 1, pending: without(slice.pending, event.values),
      profile: event.profile || slice.profile, error: event.ok ? "" : String(event.text || "failed").slice(0, 200)
    })
  }
  return slice
}

// What the Reset button changes.
function resetPatch(slice) { return slice.base && slice.profile ? profile.diff(shown(slice), slice.base) : {} }

module.exports = { key: "eq", initial: initial, reduce: reduce, ranges: ranges, shown: shown, resetPatch: resetPatch }
