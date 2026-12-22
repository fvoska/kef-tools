// The cover: one fetch for the bar and the card (core/effects/cover.js).
const test = require("node:test")
const assert = require("node:assert/strict")
const Rx = require("rxjs")
const { TestScheduler } = require("rxjs/testing")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { wantedCoverUrl, showsInputTile } = require("../../core/selectors.js")
const { coverEffect } = require("../../core/effects/cover.js")
const Model = require("../../Model.js")
const { fakePorts } = require("../helpers/ports.js")

const DIR = "/tmp/cache/kef-now/covers"
const A = "https://img.example/a.jpg?size=640"
const B = "https://img.example/b"

// The speaker plays `url` as its cover (a network source, so not an input tile).
function withCover(state, url, source) {
  const np = Object.assign(Model.emptyNowPlaying(), { state: "playing", title: "T", coverUrl: url })
  return Object.assign({}, state, { speaker: Object.assign({}, state.speaker, { source: source || "wifi", nowPlaying: np }) })
}

// The effect on a state$ that applies its own events through the reducer, as the store does.
function setup(paths) {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity // the retries wait 1000, 2000, 4000 ms
  const ports = fakePorts({ now: () => scheduler.now(), paths: paths })
  const state = new Rx.BehaviorSubject(initialState())
  const seen = []
  coverEffect(Rx.EMPTY, state.asObservable(), ports, scheduler).subscribe((e) => {
    seen.push(e)
    state.next(reduce(state.value, e))
  })
  const want = (url, source) => state.next(withCover(state.value, url, source))
  const runs = () => ports.callsTo("run").map((c) => c.args[0])
  const answer = (cmd, code, out) => ports.answer("run", (argv) => argv[0] === cmd, { code: code, stdout: out || "" })
  const at = (ms, fn) => scheduler.schedule(fn, ms)
  return { scheduler, ports, state, seen, want, runs, answer, at, cover: () => state.value.cover }
}

function download(t, code) {
  t.answer("test", 1)
  t.answer("mkdir", 0)
  t.answer("curl", code)
}

test("initial cover slice and reducer", () => {
  assert.deepEqual(initialState().cover, { url: "", file: "", status: "none", attempt: 0 })
  let s = reduce(initialState(), { type: E.COVER_LOADING, url: A })
  assert.deepEqual(s.cover, { url: A, file: "", status: "loading", attempt: 0 })
  s = reduce(s, { type: E.COVER_LOADED, url: A, file: "file:///x" })
  assert.equal(s.cover.status, "ready")
  assert.equal(reduce(s, { type: E.COVER_LOADED, url: B, file: "file:///y" }), s)
  assert.equal(reduce(s, { type: E.COVER_FAILED, url: B, attempt: 4 }), s)
  assert.equal(reduce(s, { type: E.COVER_CLEARED }).cover.status, "none")
})

test("selectors: wantedCoverUrl and showsInputTile", () => {
  assert.equal(wantedCoverUrl(initialState()), "")
  assert.equal(wantedCoverUrl(withCover(initialState(), A)), A)
  const hdmi = withCover(initialState(), A, "tv")
  hdmi.speaker.nowPlaying.playLogicPath = "kef:/playlogic"
  assert.equal(showsInputTile(hdmi), true)
  assert.equal(wantedCoverUrl(hdmi), "")
})

test("an http url is downloaded to a temp name, then moved; loaded; then pruned", () => {
  const t = setup()
  assert.deepEqual(t.seen, [])
  t.want(A)
  assert.equal(t.cover().status, "loading")
  const first = t.runs()[0]
  assert.deepEqual(first.slice(0, 2), ["test", "-s"])
  const final = first[2]
  assert.match(final, /^\/tmp\/cache\/kef-now\/covers\/[0-9a-f]{8}\.jpg$/)
  t.answer("test", 1)
  assert.deepEqual(t.runs()[1], ["mkdir", "-p", DIR])
  t.answer("mkdir", 0)
  const curl = t.runs()[2]
  const tmp = curl[curl.indexOf("-o") + 1]
  assert.match(tmp, /^\/tmp\/cache\/kef-now\/covers\/\.[0-9a-f]{8}\.\d+\.\d+\.part$/)
  assert.deepEqual(curl, ["curl", "-fsSL", "--globoff", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "10", "--max-filesize", "8388608", "-o", tmp, "--", A])
  t.answer("curl", 0)
  assert.deepEqual(t.runs()[3], ["mv", "-f", tmp, final])
  assert.equal(t.cover().status, "loading")
  t.answer("mv", 0)
  assert.deepEqual(t.cover(), { url: A, file: "file://" + final, status: "ready", attempt: 0 })
  const prune = t.runs()[4]
  assert.deepEqual([prune[0], prune[1], prune[3], prune[4]], ["sh", "-c", "kef-now", DIR])
  assert.ok(!prune[2].includes("http") && prune[2].includes("tail -n +21"))
})

test("a url without an extension gets .img", () => {
  const t = setup()
  t.want(B)
  assert.match(t.runs()[0][2], /\.img$/)
})

test("a file that is already cached is not downloaded again", () => {
  const t = setup()
  t.want(A)
  t.answer("test", 0)
  assert.equal(t.cover().status, "ready")
  assert.match(t.cover().file, /^file:\/\/\/tmp\/cache\/kef-now\/covers\//)
  assert.deepEqual(t.runs().map((r) => r[0]), ["test"])
})

test("the file:// URL of a cached cover is percent-encoded; the commands get the plain path", () => {
  const t = setup({ cache: "/home/me/my cache#1" })
  t.want(A)
  assert.equal(t.runs()[0][2].indexOf("/home/me/my cache#1/kef-now/covers/"), 0)
  t.answer("test", 0)
  assert.match(t.cover().file, /^file:\/\/\/home\/me\/my%20cache%231\/kef-now\/covers\/[0-9a-f]{8}\.jpg$/)
})

test("a file:// url is shown as it is, with no run", () => {
  const t = setup()
  t.want("file:///tmp/c.png")
  assert.deepEqual(t.cover(), { url: "file:///tmp/c.png", file: "file:///tmp/c.png", status: "ready", attempt: 0 })
  assert.deepEqual(t.runs(), [])
})

test("a failed download is tried again after 1000, 2000 and 4000 ms, then given up", () => {
  const t = setup()
  t.want(A)
  download(t, 22)
  t.answer("rm", 0)
  assert.deepEqual(t.cover(), { url: A, file: "", status: "loading", attempt: 1 })
  assert.deepEqual(t.seen.filter((e) => e.type === E.LOG_LINE), [{ type: E.LOG_LINE, level: "info", text: "cover, try 1 of 4 failed" }])
  const tests = () => t.runs().filter((r) => r[0] === "test").length
  t.at(999, () => assert.equal(tests(), 1))
  t.at(1001, () => { assert.equal(tests(), 2); download(t, 22); t.answer("rm", 0) })
  t.at(2999, () => assert.equal(tests(), 2))
  t.at(3002, () => { assert.equal(tests(), 3); download(t, 22); t.answer("rm", 0) })
  t.at(6999, () => assert.equal(tests(), 3))
  t.at(7003, () => { assert.equal(tests(), 4); download(t, 22); t.answer("rm", 0) })
  t.scheduler.flush()
  assert.deepEqual(t.cover(), { url: A, file: "", status: "failed", attempt: 4 })
  assert.deepEqual(t.seen.filter((e) => e.type === E.LOG_LINE).map((e) => [e.level, e.text]), [
    ["info", "cover, try 1 of 4 failed"], ["info", "cover, try 2 of 4 failed"],
    ["info", "cover, try 3 of 4 failed"], ["warn", "cover, try 4 of 4 failed; giving up until the cover changes"]])
  assert.deepEqual(t.seen.filter((e) => e.type === E.COVER_FAILED).map((e) => e.attempt), [1, 2, 3, 4])
  assert.equal(tests(), 4)
})

test("a failed start of a run (code -1 or an error) counts as a failed try", () => {
  const t = setup()
  t.want(A)
  t.answer("test", 1)
  t.answer("mkdir", 0)
  t.ports.callsTo("run").find((c) => c.args[0][0] === "curl").subject.error(new Error("no process"))
  t.answer("rm", 0)
  assert.equal(t.cover().attempt, 1)
})

test("a new track while the old cover downloads: the old run is dropped and its late answer ignored", () => {
  const t = setup()
  t.want(A)
  t.answer("test", 1)
  t.answer("mkdir", 0)
  const curlA = t.ports.callsTo("run").find((c) => c.args[0][0] === "curl")
  assert.equal(curlA.subject.observed, true)
  t.want(B)
  assert.equal(curlA.subject.observed, false)
  assert.equal(t.cover().url, B)
  assert.equal(t.cover().file, "")
  // A late answer for A changes nothing.
  curlA.subject.next({ code: 0 })
  assert.equal(t.cover().url, B)
  assert.equal(t.cover().file, "")
  t.answer("test", 0)
  assert.equal(t.cover().url, B)
  assert.equal(t.cover().status, "ready")
  assert.ok(t.cover().file.startsWith("file://"))
})

test("a new track while the old cover waits to retry: no retry for the old one", () => {
  const t = setup()
  t.want(A)
  download(t, 22)
  t.answer("rm", 0)
  t.want("")
  assert.deepEqual(t.cover(), { url: "", file: "", status: "none", attempt: 0 })
  t.scheduler.flush()
  assert.equal(t.runs().filter((r) => r[0] === "test").length, 1)
})

test("nothing wanted: cleared", () => {
  const t = setup()
  t.want(A)
  t.answer("test", 0)
  t.want("")
  assert.deepEqual(t.cover(), { url: "", file: "", status: "none", attempt: 0 })
})

test("two tries for the same url write to different temp files (A, B, A)", () => {
  const t = setup()
  const tmpOf = (c) => c.args[0][c.args[0].indexOf("-o") + 1]
  t.want(A)
  t.answer("test", 1)
  t.answer("mkdir", 0)
  t.want(B)
  t.want(A)
  // The dropped tries of A and B stay open in the fake; answer the live one.
  const live = (cmd) => t.ports.callsTo("run").filter((c) => c.args[0][0] === cmd && c.subject.observed).pop()
  live("test").subject.next({ code: 1 })
  live("mkdir").subject.next({ code: 0 })
  const curls = t.ports.callsTo("run").filter((c) => c.args[0][0] === "curl")
  assert.equal(curls.length, 2)
  assert.equal(curls[0].subject.observed, false)
  assert.notEqual(tmpOf(curls[0]), tmpOf(curls[1]))
})

test("a hostile wanted url is cleared and no run starts", () => {
  for (const url of ["-o/etc/x", "-K/tmp/cfg", "ftp://x/a.jpg", "javascript:alert(1)", " https://x/a.jpg", "--config=/x"]) {
    const t = setup()
    t.want(url)
    assert.equal(t.cover().status, "none", url)
    assert.deepEqual(t.runs(), [], url)
  }
})
