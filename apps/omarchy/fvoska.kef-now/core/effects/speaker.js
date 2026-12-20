// The connection to the speaker (today's Service.qml restart / subscribe /
// poll / disconnected / refreshAll). One connection per host: when
// settings.host changes, the old connection's requests are cancelled
// (switchMap) and a new one starts with a new generation.
//
// A connection: subscribe to the event queue; on success read every
// subscribed path once and long-poll the queue, one poll after the other. A
// failed subscribe or poll gives speaker/lost and a new subscribe after
// 1, 2, 4, 8, 15, 15, … s; a subscribe that succeeds sets the wait back to 1 s.
var Rx = require("rxjs")
var Model = require("../../Model.js")
var E = require("../events.js").E
var MAX_BACKOFF_S = require("../slices/speaker.js").MAX_BACKOFF_S

var TIMEOUT_MS = 15000
var POLL_TIMEOUT_S = 10
var MAX_POLL_ITEMS = 200

var NO_ANSWER = { ok: false, status: 0, json: null, text: "" }

function reason(res) { return res.status ? "HTTP " + res.status : "no answer" }

function connection(host, generation, ports, scheduler) {
  var base = "http://" + host + ":80"
  var backoff = 1

  // One request; always one reply (a failure is a reply that is not ok).
  function request(method, path, body) {
    var req = { method: method, url: base + path, timeoutMs: TIMEOUT_MS }
    if (body !== undefined) {
      req.headers = { "Content-Type": "application/json" }
      req.body = JSON.stringify(body)
    }
    return Rx.defer(function () { return ports.http(req) }).pipe(
      Rx.take(1),
      Rx.defaultIfEmpty(NO_ANSWER),
      Rx.catchError(function (err) { return Rx.of({ ok: false, status: 0, json: null, text: String(err) }) }))
  }

  function ev(event) { event.generation = generation; return { event: event } }

  // Each step gives events ({ event }) and the next steps ({ run, … }).
  function lost(stage, res) {
    var delay = backoff
    backoff = Math.min(backoff * 2, MAX_BACKOFF_S)
    return Rx.of(
      ev({ type: E.SPEAKER_LOST, reason: reason(res), stage: stage, text: String(res.text || "") }),
      { run: "wait", ms: delay * 1000 })
  }

  var steps = {
    subscribe: function () {
      var entries = Model.subscribedPaths.map(function (p) { return { path: p, type: "itemWithValue" } })
      return request("POST", "/api/event/modifyQueue", { subscribe: entries, unsubscribe: [] }).pipe(
        Rx.mergeMap(function (res) {
          if (!res.ok || typeof res.json !== "string" || res.json === "") return lost("subscribe", res)
          backoff = 1
          return Rx.of(
            ev({ type: E.SPEAKER_SUBSCRIBED, queueId: res.json }),
            { run: "refresh" },
            { run: "poll", queueId: res.json })
        }))
    },
    wait: function (step) {
      return Rx.timer(step.ms, scheduler).pipe(Rx.map(function () { return { run: "subscribe" } }))
    },
    refresh: function () {
      return Rx.from(Model.subscribedPaths).pipe(Rx.mergeMap(function (path) {
        return request("GET", "/api/getData?path=" + encodeURIComponent(path) + "&roles=value").pipe(
          Rx.map(function (res) {
            return res.ok
              ? ev({ type: E.SPEAKER_READ, path: path, value: Model.unwrap(res.json), at: ports.now() })
              : ev({ type: E.SPEAKER_READ_FAILED, path: path, status: res.status, text: String(res.text || "") })
          }))
      }))
    },
    poll: function (step) {
      return request("GET", "/api/event/pollQueue?queueId=" + encodeURIComponent(step.queueId)
        + "&timeout=" + POLL_TIMEOUT_S).pipe(
        Rx.mergeMap(function (res) {
          if (!res.ok || !Array.isArray(res.json)) return lost("poll", res)
          var items = res.json.slice(0, MAX_POLL_ITEMS)
            .filter(function (item) { return item && typeof item.path === "string" })
            .map(function (item) { return { path: item.path, value: item.itemValue } })
          var out = items.length > 0 ? [ev({ type: E.SPEAKER_POLLED, items: items, at: ports.now() })] : []
          out.push({ run: "poll", queueId: step.queueId })
          return Rx.from(out)
        }))
    }
  }

  return Rx.of(ev({ type: E.SPEAKER_CONNECTING }), { run: "subscribe" }).pipe(
    Rx.expand(function (item) { return item.run ? steps[item.run](item) : Rx.EMPTY }),
    Rx.filter(function (item) { return !!item.event }),
    Rx.map(function (item) { return item.event }))
}

function speakerEffect(event$, state$, ports, scheduler) {
  return Rx.defer(function () {
    // The highest generation this effect gave out: two host changes before
    // the first speaker/connecting is reduced still get two generations.
    var issued = 0
    return state$.pipe(
      Rx.distinctUntilChanged(function (a, b) { return a.settings.host === b.settings.host }),
      Rx.switchMap(function (s) {
        var generation = Math.max(s.speaker.generation, issued) + 1
        var host = s.settings.host
        if (host === "") {
          // At start the speaker is idle already: nothing to stop.
          if (s.speaker.connection === "idle" && issued === 0) return Rx.EMPTY
          issued = generation
          return Rx.of({ type: E.SPEAKER_IDLE, generation: generation })
        }
        issued = generation
        return connection(host, generation, ports, scheduler)
      }))
  })
}

module.exports = { speakerEffect: speakerEffect, TIMEOUT_MS: TIMEOUT_MS }
