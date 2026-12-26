// Runs KEF Now's core without the Omarchy shell (on a Mac), for one command of
// bin/kef-now-cli: what Service.qml is in the shell. Node's own modules only.
//
// stdin: a line per call, ["cli", "[\"eq\"]"] or ["volumeUp"]; stdout: a line per
// answer, as JSON text. When stdin ends it stops a calibration, waits until the
// user's EQ is back and everything is saved, and exits.
"use strict"
const { spawn } = require("node:child_process")
const fs = require("node:fs")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const readline = require("node:readline")
const core = require("../build/kef-core.js")

const { Rx, E } = core
const mac = process.platform === "darwin"
const plugin = path.resolve(__dirname, "..")
const strings = JSON.parse(fs.readFileSync(path.join(plugin, "i18n/en.json"), "utf8"))
const under = (variable, fallback) => path.join(process.env[variable] || path.join(os.homedir(), fallback), "kef-now")
const config = under("XDG_CONFIG_HOME", ".config")
const state = under("XDG_STATE_HOME", ".local/state")
const files = {
  settings: path.join(config, "settings.json"), assumptions: path.join(config, "assumptions.json"), profiles: path.join(config, "eq-profiles.json"),
  tune: path.join(state, "calibration.json"), log: path.join(state, "kef-now.log")
}
const FOR_THE_SHELL = ["roonEffect", "massEffect", "cliampEffect", "keysEffect", "coverEffect", "mediaServiceEffect"]

// A view text (core/cli.js) as plain text; the same as tr() in Service.qml.
function tr(x) {
  if (x === null || x === undefined) return ""
  if (Array.isArray(x)) return x.map(tr).join("")
  if (typeof x !== "object") return String(x)
  if (x.text !== undefined) return String(x.text)
  const args = (x.args || []).map(tr)
  return String(strings[x.key] === undefined ? x.key : strings[x.key]).replace(/%(\d)/g, (m, n) => (args[n - 1] === undefined ? m : args[n - 1]))
}

// ------------------------------------------------------------ one at a time

const lock = path.join(state, "host.lock")
function alive(pid) { try { process.kill(pid, 0); return true } catch (e) { return e.code === "EPERM" } }
function takeLock() {
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: "wx" }); return true } catch (e) { if (e.code !== "EEXIST") throw e }
    const pid = Number(fs.readFileSync(lock, "utf8"))
    if (pid > 0 && alive(pid)) return false
    fs.rmSync(lock, { force: true })
  }
  return false
}

// ------------------------------------------------------------ ports

let busy = 0   // changes and saves that have no answer yet
const counted = (start) => new Rx.Observable((sub) => {
  busy++
  let open = true
  const done = () => { if (open) { open = false; busy-- } }
  const inner = start().subscribe({ next: (v) => sub.next(v), error: (e) => { done(); sub.error(e) }, complete: () => { done(); sub.complete() } })
  return () => { done(); inner.unsubscribe() }
})

const agent = new http.Agent({ keepAlive: false })
function httpPort(req) {
  const ask = () => new Rx.Observable((sub) => {
    let over = false
    const end = (r) => { if (!over) { over = true; sub.next(r); sub.complete() } }
    const fail = (e) => setImmediate(() => end({ ok: false, status: 0, json: null, text: String((e && e.message) || e), dateMs: NaN }))
    const limit = req.maxBytes > 0 ? req.maxBytes : 4 * 1024 * 1024
    let call = null
    try {
      call = http.request(req.url, { method: req.method || "GET", headers: req.headers || {}, agent }, (res) => {
        const parts = []
        let size = 0
        const answer = { status: res.statusCode, dateMs: Date.parse(res.headers.date || "") }
        res.on("data", (d) => {
          size += d.length
          if (size > limit) { end({ ok: false, json: null, text: "response too large", ...answer }); call.destroy() } else parts.push(d)
        })
        res.on("error", fail)
        res.on("end", () => {
          const text = Buffer.concat(parts).toString("utf8")
          let json = null
          let parsed = text === ""
          try { if (text !== "") { json = JSON.parse(text); parsed = true } } catch (e) { json = null }
          end({ ok: res.statusCode >= 200 && res.statusCode < 300 && parsed, json, text, ...answer })
        })
      })
      call.setTimeout(req.timeoutMs || 15000, () => call.destroy(new Error("timeout")))
      call.on("error", fail)
      call.end(req.body === undefined || req.body === null ? undefined : req.body)
    } catch (e) { fail(e) }
    return () => { over = true; if (call) call.destroy() }
  })
  return req.method === "POST" && /setData/.test(req.url) ? counted(ask) : ask()
}

// The core names Linux's commands; the Mac has its own for the same.
function own(argv) {
  if (argv[0] === "python3") return [process.env.KEF_NOW_PYTHON || "python3", ...argv.slice(1)]
  if (!mac) return argv
  if (argv[0] === "wl-copy") return ["pbcopy"]
  if (argv[0] === "sh" && /wl-copy/.test(argv[2])) return ["sh", "-c", 'pbcopy < "$1"', "kef-now", argv[4]]
  if (argv[0] === "systemd-inhibit") return ["caffeinate", "-ims", "-t", "3600"]
  if (argv[0] === "omarchy") return ["open", "-t", argv[argv.length - 1]]
  return argv
}

const children = new Set()
function child(argv, options, stdin) {
  const [cmd, ...args] = own(argv)
  const p = spawn(cmd, args, { stdio: [typeof stdin === "string" ? "pipe" : "ignore", "pipe", "ignore"], ...options })
  children.add(p)
  p.on("close", () => children.delete(p))
  p.on("error", () => children.delete(p))
  if (typeof stdin === "string") { p.stdin.on("error", () => {}); p.stdin.end(stdin) }
  return p
}
function runPort(argv, opts) {
  const o = opts || {}
  const run = () => new Rx.Observable((sub) => {
    const p = child(argv, { env: { ...process.env, ...o.env } }, o.stdin)
    const parts = []
    const end = (code) => { sub.next({ code, stdout: Buffer.concat(parts).toString("utf8") }); sub.complete() }
    p.stdout.on("data", (d) => parts.push(d))
    p.on("error", () => end(-1))
    p.on("close", (code) => end(code === null ? -1 : code))
    return () => p.kill()
  })
  return argv.some((x) => /kef-now-send$/.test(x)) ? counted(run) : run()
}
function linesPort(argv) {
  return new Rx.Observable((sub) => {
    const p = child(argv, {})
    const lines = readline.createInterface({ input: p.stdout })
    let code = null
    let read = false
    const end = () => { if (code !== null && read) { sub.next({ code }); sub.complete() } }
    lines.on("line", (line) => sub.next({ line: line.slice(0, 65536) }))
    lines.on("close", () => { read = true; end() })
    p.on("error", () => { code = -1; read = true; end() })
    p.on("close", (c) => { code = c === null ? -1 : c; end() })
    return () => p.kill()
  })
}

// Whole or not at all: a new file takes the old one's place.
function save(file) {
  return (text) => counted(() => new Rx.Observable((sub) => {
    const answer = (ok) => { sub.next(ok); sub.complete() }
    const next = file + "." + process.pid + ".new"
    fs.mkdir(path.dirname(file), { recursive: true }, () => {
      fs.writeFile(next, text, (e) => (e ? answer(false) : fs.rename(next, file, (e2) => answer(!e2))))
    })
  }))
}

function notify(n) {
  const [title, body] = [tr(n.title), tr(n.body)]
  const argv = mac ? ["osascript", "-e", "on run a", "-e", "display notification (item 2 of a) with title (item 1 of a)", "-e", "end run", title, body]
    : ["notify-send", "--app-name=KEF Now", "--", title, body]
  child(argv, {}).stdout.resume()
}

const nothing = () => {}
const bin = (name) => path.join(plugin, "bin", name)
const ports = {
  now: () => Date.now(), http: httpPort, run: runPort, lines: linesPort,
  saveSettings: save(files.settings), saveLog: save(files.log), saveTune: save(files.tune), saveProfiles: save(files.profiles),
  roon: { start: nothing, stop: nothing, write: nothing }, cliamp: { command: nothing }, osd: nothing,
  launch: (argv) => child(argv, {}).stdout.resume(), notify, warn: nothing, secretService: "kef-now",
  paths: { config, state, cache: under("XDG_CACHE_HOME", ".cache"), roonHelper: "", measureHelper: bin("kef-now-measure"), sendHelper: bin("kef-now-send"), logPath: files.log }
}

// ------------------------------------------------------------ calls

let store = null
let changedAt = 0
const now = () => store.getState()
const can = (what) => !!core.selectors.ipc(now())[what]
function send(event) {
  if (event.type !== E.UI_EQ_ASK && event.type !== E.UI_TUNE_DEVICES) changedAt = Date.now()
  store.dispatch(event)
}
const when = (what, event) => () => { if (!can(what)) return "unavailable"; send(event); return "ok" }
const calls = {
  cli: (json) => {
    const r = core.cli(now(), JSON.parse(json).map(String))
    r.events.forEach(send)
    return JSON.stringify({ ok: r.ok, wait: !!r.wait, then: r.then || null, text: r.lines.map(tr).join("\n"), data: r.data })
  },
  volumeUp: when("canStepVolume", { type: E.UI_VOLUME_STEP, direction: "up" }),
  volumeDown: when("canStepVolume", { type: E.UI_VOLUME_STEP, direction: "down" }),
  mute: when("canMute", { type: E.UI_MUTE_TOGGLE, osd: false }),
  playPause: when("ownsMediaKeys", { type: E.UI_PLAY_PAUSE }),
  next: when("ownsMediaKeys", { type: E.UI_NEXT }),
  previous: when("ownsMediaKeys", { type: E.UI_PREVIOUS }),
  power: when("canPower", { type: E.UI_POWER }),
  seek: (seconds) => { const n = parseFloat(seconds); return isNaN(n) ? "unavailable" : when("canSeek", { type: E.UI_SEEK, ms: Math.round(n * 1000) })() },
  openLog: () => { send({ type: E.UI_OPEN_LOG }); return "ok" },
  copyLog: () => { send({ type: E.UI_COPY_LOG }); return "ok" },
  logPath: () => files.log,
  status: () => JSON.stringify(core.selectors.statusView(now(), Date.now()))
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
async function until(test, ms) {
  const end = Date.now() + ms
  while (!test() && Date.now() < end) await sleep(25)
  return test()
}

// Is there something on its way to the speaker or a file? A change of the EQ is
// copied to the other inputs a second after it, settings are saved 0.2 s after.
function settled() {
  const s = now()
  return busy === 0 && !s.tune.run && !s.eq.writing && !s.eq.load && Object.keys(s.eq.pending).length === 0 && !s.eq.copying && Date.now() - changedAt > 1700
}

async function main() {
  if (!takeLock()) {
    const text = "KEF Now is busy in another terminal. Wait until it is done, or press Ctrl+C there."
    for await (const line of readline.createInterface({ input: process.stdin })) if (line) process.stdout.write(JSON.stringify(JSON.stringify({ ok: false, text, data: null })) + "\n")
    return
  }
  process.on("exit", () => { children.forEach((p) => p.kill()); fs.rmSync(lock, { force: true }) })
  // What runs is put back first: see the end of main().
  for (const name of ["SIGINT", "SIGHUP", "SIGTERM"]) process.on(name, () => process.stdin.destroy())

  core.installTimers({ start: (fn, ms, repeat) => (repeat ? setInterval(fn, ms) : setTimeout(fn, ms)), stop: (t) => clearInterval(t) })
  const read = (file) => { try { return fs.readFileSync(file, "utf8") } catch (e) { return "" } }
  const effects = core.defaultEffects.filter((fx) => FOR_THE_SHELL.indexOf(fx.name) < 0)
  store = core.createStore(ports, { effects })
  let writes = 0
  store.state$.subscribe((s) => { if (s.eq.writes !== writes || s.tune.run) { writes = s.eq.writes; changedAt = Date.now() } })
  store.dispatch({ type: E.LOG_LOADED, text: read(files.log) })
  store.dispatch({ type: E.ASSUMPTIONS_READ, text: read(files.assumptions) })
  store.dispatch({ type: E.TUNE_LOADED, text: read(files.tune) })
  store.dispatch({ type: E.PROFILES_READ, text: read(files.profiles) })
  store.dispatch(fs.existsSync(files.settings) ? { type: E.SETTINGS_READ, text: read(files.settings) } : { type: E.SETTINGS_MISSING })

  // The first answer is about the speaker as it is, not as unknown.
  const first = (async () => {
    const s = () => now().speaker
    if (now().settings.host === "") return
    await until(() => s().connection === "connected" || s().connection === "reconnecting", 5000)
    if (s().connection === "connected") await until(() => s().source !== "unknown" && s().status !== "" && s().loadedNowPlaying, 1500)
    // An EQ that a run which died left on the speaker goes back first.
    if (s().connection === "connected") await until(() => now().tune.restore === null, 15000)
  })()
  for await (const line of readline.createInterface({ input: process.stdin })) {
    await first
    let answer = ""
    try {
      const [name, ...args] = JSON.parse(line)
      answer = Object.prototype.hasOwnProperty.call(calls, name) ? calls[name](...args) : ""
    } catch (e) { answer = JSON.stringify({ ok: false, text: "KEF Now failed: " + e.message, data: null }) }
    process.stdout.write(JSON.stringify(answer) + "\n")
  }
}

process.stdout.on("error", () => {})
main().catch((e) => { if (e.code !== "ERR_STREAM_PREMATURE_CLOSE" && e.code !== "ABORT_ERR") process.stderr.write("kef-now-host: " + e.stack + "\n") }).then(async () => {
  if (store) {
    if (now().tune.run) store.dispatch({ type: E.UI_TUNE_CANCEL })
    await until(settled, 30000)
    // The log is written a second after its last line.
    if (changedAt > 0) await sleep(1100)
  }
  process.exit(0)
})
