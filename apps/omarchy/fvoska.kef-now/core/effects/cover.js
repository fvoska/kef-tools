// The cover, fetched once for every surface. When the wanted URL changes,
// the old fetch is dropped (switchMap) and the new one starts. http(s) covers
// go into <cache>/kef-now/covers/ (a file that is already there is used);
// file:// covers are shown as they are. A failed try is repeated after
// 1, 2 and 4 s. After a download the newest 20 files stay.
// Each run argument is its own argv element; no shell sees the URL.
var Rx = require("rxjs")
var E = require("../events.js").E
var selectors = require("../selectors.js")

var RETRY_DELAYS = [1000, 2000, 4000]
var TRIES = RETRY_DELAYS.length + 1
var KEEP = 20
// ls without -A would skip the .part files; dir is $1, nothing else is in the script.
var PRUNE = 'ls -1At "$1" | tail -n +' + (KEEP + 1) + ' | while IFS= read -r f; do rm -f -- "$1/$f"; done'

// 32-bit FNV-1a, 8 hex digits.
function hash(text) {
  var h = 0x811c9dc5
  for (var i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff
    h = Math.imul(h, 0x01000193) >>> 0
  }
  var t = h.toString(16)
  while (t.length < 8) t = "0" + t
  return t
}

function extension(url) {
  var path = url.replace(/^[a-z]+:\/\/[^\/]*/i, "").replace(/[?#].*$/, "")
  var m = /\.([A-Za-z0-9]{1,5})$/.exec(path)
  return m ? "." + m[1].toLowerCase() : ".img"
}

// One run; a failed start or a stream error is code -1.
function run(ports, argv) {
  return Rx.defer(function () { return ports.run(argv, {}) }).pipe(
    Rx.take(1),
    Rx.defaultIfEmpty({ code: -1 }),
    Rx.catchError(function () { return Rx.of({ code: -1 }) })
  )
}

// A file:// URL of a local path: percent-encoded (a space in the cache
// path is %20); encodeURI keeps "?" and "#", which a path may hold too.
function fileUrl(path) {
  return "file://" + encodeURI(path).replace(/[?#]/g, function (c) { return encodeURIComponent(c) })
}

function log(level, text) { return { type: E.LOG_LINE, level: level, text: text } }

function fetchCover(url, ports, scheduler, nextId) {
  var dir = String(ports.paths.cache) + "/kef-now/covers"
  var name = hash(url) + extension(url)
  var final = dir + "/" + name
  var tmp = ""
  var loaded = { type: E.COVER_LOADED, url: url, file: fileUrl(final) }

  // true: the file is in the cache.
  function download() {
    return run(ports, ["test", "-s", final]).pipe(Rx.mergeMap(function (have) {
      if (have.code === 0) return Rx.of({ ok: true, fresh: false })
      return run(ports, ["mkdir", "-p", dir]).pipe(
        Rx.mergeMap(function () {
          return run(ports, ["curl", "-fsSL", "--globoff", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "10", "--max-filesize", "8388608", "-o", tmp, "--", url])
        }),
        Rx.mergeMap(function (got) {
          if (got.code !== 0) return run(ports, ["rm", "-f", tmp]).pipe(Rx.map(function () { return { ok: false } }))
          return run(ports, ["mv", "-f", tmp, final]).pipe(Rx.map(function (moved) {
            return { ok: moved.code === 0, fresh: moved.code === 0 }
          }))
        })
      )
    }))
  }

  function attempt(n) {
    // A temp name of its own per try: an aborted curl of an earlier try may
    // still write to its file, and must not share it with this one.
    tmp = dir + "/." + hash(url) + "." + ports.now() + "." + nextId() + ".part"
    return download().pipe(Rx.mergeMap(function (r) {
      if (r.ok) {
        return r.fresh
          ? Rx.concat(Rx.of(loaded), run(ports, ["sh", "-c", PRUNE, "kef-now", dir]).pipe(Rx.ignoreElements()))
          : Rx.of(loaded)
      }
      var failed = { type: E.COVER_FAILED, url: url, attempt: n }
      if (n >= TRIES)
        return Rx.of(failed, log("warn", "cover, try " + n + " of " + TRIES + " failed; giving up until the cover changes"))
      return Rx.concat(
        Rx.of(failed, log("info", "cover, try " + n + " of " + TRIES + " failed")),
        Rx.timer(RETRY_DELAYS[n - 1], scheduler).pipe(Rx.mergeMap(function () { return attempt(n + 1) }))
      )
    }))
  }
  return attempt(1)
}

function coverEffect(event$, state$, ports, scheduler) {
  var counter = 0
  function nextId() { return ++counter }
  return state$.pipe(
    Rx.map(selectors.wantedCoverUrl),
    Rx.distinctUntilChanged(),
    // Nothing wanted at the start: nothing to clear.
    Rx.filter(function (url, i) { return i > 0 || url !== "" }),
    Rx.switchMap(function (url) {
      if (/^file:\/\//i.test(url)) return Rx.of({ type: E.COVER_LOADING, url: url }, { type: E.COVER_LOADED, url: url, file: url })
      if (!/^https?:\/\//i.test(url)) return Rx.of({ type: E.COVER_CLEARED })
      return Rx.concat(Rx.of({ type: E.COVER_LOADING, url: url }), fetchCover(url, ports, scheduler, nextId))
    })
  )
}

module.exports = { coverEffect: coverEffect }
