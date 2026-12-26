// Requests to the speaker's HTTP API, shared by the connection (effects/
// speaker.js) and the writes (effects/writes.js). A request always gives
// exactly one reply: a failure (an error, no answer) is a reply that is not ok.
//
// Newer firmware (2.2.91 on an LSX II LT) refuses a plain change with HTTP 401
// and wants it signed, over HTTPS with KEF's own certificate, which the shell
// cannot accept: bin/kef-now-send does that. What was refused once goes there
// at once from then on, path by path, so that what the speaker still takes
// the plain way stays quick.
var Rx = require("rxjs")

var TIMEOUT_MS = 15000
// The speaker's replies are small; a bigger one is not the speaker's (the
// http port answers it as not ok, "response too large").
var MAX_REPLY = 512 * 1024
var NO_ANSWER = { ok: false, status: 0, json: null, text: "" }

function reason(res) { return res.status ? "HTTP " + res.status : "no answer" }

// Per shell (its ports): what must be signed, and the speakers that know us.
var shells = new WeakMap()
function memory(ports) {
  var m = shells.get(ports)
  if (!m) { m = { signed: {}, known: {} }; shells.set(ports, m) }
  return m
}

// What a body changes: every speaker path is refused or taken by itself.
function nodeOf(text) {
  var m = /^\{\s*"path":\s*"([^"]*)"/.exec(text)
  return m ? m[1] : ""
}

// The helper's answer as a reply. No answer from the speaker: status 0.
function signed(ports, host, path, text) {
  var m = memory(ports)
  var ask = JSON.stringify({ host: host, target: path, body: text, register: !m.known[host] })
  return Rx.defer(function () { return ports.run(["python3", "-I", ports.paths.sendHelper], { stdin: ask }) }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty({ code: -1, stdout: "" }),
    Rx.catchError(function () { return Rx.of({ code: -1, stdout: "" }) }),
    Rx.map(function (r) {
      var a = null
      try { a = JSON.parse(r.stdout) } catch (e) { a = null }
      if (!a || typeof a !== "object") return Object.assign({ helper: false }, NO_ANSWER)
      m.known[host] = !!a.registered || (!!a.ok && !!m.known[host])
      var said = String(a.text || "")
      var json = null
      try { json = JSON.parse(said) } catch (e) { json = null }
      return { ok: !!a.ok, status: Number(a.status) || 0, json: json, text: said, helper: true }
    }))
}

// The plain way, and signed when that is refused.
function change(ports, host, path, text, plain) {
  var m = memory(ports)
  var key = host + " " + path + " " + nodeOf(text)
  function sign(first) {
    return signed(ports, host, path, text).pipe(Rx.map(function (res) {
      // Without a secure connection the plain way is tried again next time.
      if (res.status) m.signed[key] = true
      else delete m.signed[key]
      if (res.status || !first) return res
      return Object.assign({}, first, { text: res.helper ? res.text : first.text })
    }))
  }
  if (m.signed[key]) return sign(null)
  return plain.pipe(Rx.mergeMap(function (res) { return res.status === 401 ? sign(res) : Rx.of(res) }))
}

function request(ports, host, method, path, body) {
  var req = { method: method, url: "http://" + host + ":80" + path, timeoutMs: TIMEOUT_MS, maxBytes: MAX_REPLY }
  if (body !== undefined) {
    req.headers = { "Content-Type": "application/json" }
    req.body = typeof body === "string" ? body : JSON.stringify(body)   // a string is JSON text already
  }
  var plain = Rx.defer(function () { return ports.http(req) }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty(NO_ANSWER),
    Rx.catchError(function (err) { return Rx.of({ ok: false, status: 0, json: null, text: String(err) }) }))
  if (method !== "POST") return plain
  return Rx.defer(function () { return change(ports, host, path, req.body, plain) })
}

function getData(ports, host, path) {
  return request(ports, host, "GET", "/api/getData?path=" + encodeURIComponent(path) + "&roles=value")
}

function setData(ports, host, path, roles, value) {
  return request(ports, host, "POST", "/api/setData", { path: path, roles: roles, value: value })
}

module.exports = {
  request: request, getData: getData, setData: setData, reason: reason, TIMEOUT_MS: TIMEOUT_MS, MAX_REPLY: MAX_REPLY
}
