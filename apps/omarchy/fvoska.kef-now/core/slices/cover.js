// The cover slice: the one cover both the bar and the card show. status:
// none | loading | ready | failed. An answer for another URL than the
// wanted one (a late one) is ignored.
var E = require("../events.js").E

var LAST_ATTEMPT = 4

function initial() { return { url: "", file: "", status: "none", attempt: 0 } }

function reduce(slice, event) {
  if (event.type === E.COVER_LOADING)
    return { url: String(event.url), file: "", status: "loading", attempt: 0 }
  if (event.type === E.COVER_CLEARED)
    return slice.status === "none" && slice.url === "" ? slice : initial()
  if (event.type === E.COVER_LOADED && event.url === slice.url)
    return { url: slice.url, file: String(event.file), status: "ready", attempt: slice.attempt }
  if (event.type === E.COVER_FAILED && event.url === slice.url) {
    var last = event.attempt >= LAST_ATTEMPT
    return { url: slice.url, file: "", status: last ? "failed" : "loading", attempt: event.attempt }
  }
  return slice
}

module.exports = { key: "cover", initial: initial, reduce: reduce }
