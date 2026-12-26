// Fake ports for core tests (the real ones are in Service.qml). Every call is
// recorded in `ports.calls` as { name, args }. A port that returns an
// Observable gives a new Subject per call, kept in `ports.subjects[name]`, so
// the test decides what it answers and when. Pass `overrides[name]` (a
// function) to answer in its place; the call is still recorded.
// Nested ports are named with a dot: "roon.start", "cliamp.command".
// `ports.secretService` is the keyring service (Service.qml: env KEF_NOW_SECRET_SERVICE, default "kef-now").
// `ports.answer(name, match, value)` answers the first open call to a stream
// port whose args match (`match(...args)` is true): its Subject gives
// `value` and completes. `ports.open(name)` lists the calls not answered yet.
const { Subject } = require("rxjs")

function fakePorts(overrides) {
  const o = overrides || {}
  const ports = { calls: [], subjects: {} }

  const record = (name, args) => ports.calls.push({ name: name, args: args })
  const callsTo = (name) => ports.calls.filter((c) => c.name === name)

  // A port whose result is an Observable.
  const stream = (name) => function () {
    const args = Array.prototype.slice.call(arguments)
    record(name, args)
    if (typeof o[name] === "function") return o[name].apply(null, args)
    const s = new Subject()
    ;(ports.subjects[name] = ports.subjects[name] || []).push(s)
    ports.calls[ports.calls.length - 1].subject = s
    return s
  }
  // A port with no result.
  const action = (name) => function () {
    const args = Array.prototype.slice.call(arguments)
    record(name, args)
    if (typeof o[name] === "function") return o[name].apply(null, args)
  }

  ports.callsTo = callsTo
  ports.open = (name) => callsTo(name).filter((c) => c.subject && !c.answered)
  ports.answer = (name, match, value) => {
    const c = ports.open(name).find((call) => match.apply(null, call.args))
    if (!c) throw new Error("no open " + name + " call matches")
    c.answered = true
    c.subject.next(value)
    c.subject.complete()
    return c
  }
  ports.now = typeof o.now === "function" ? o.now : () => 0
  ports.http = stream("http")
  ports.run = stream("run")
  ports.lines = stream("lines")
  ports.saveSettings = stream("saveSettings")
  ports.saveLog = stream("saveLog")
  ports.saveTune = stream("saveTune")
  ports.saveProfiles = stream("saveProfiles")
  ports.notify = action("notify")
  ports.roon = { start: action("roon.start"), stop: action("roon.stop"), write: action("roon.write") }
  ports.cliamp = { command: action("cliamp.command") }
  ports.osd = action("osd")
  ports.launch = action("launch")
  ports.warn = action("warn")
  ports.secretService = typeof o.secretService === "string" ? o.secretService : "kef-now"
  ports.paths = Object.assign({
    config: "/cfg/kef-now", state: "/state/kef-now", cache: "/tmp/cache",
    roonHelper: "/plugin/bin/kef-now-roon", measureHelper: "/plugin/bin/kef-now-measure", fansHelper: "/plugin/bin/kef-now-fans", sendHelper: "/plugin/bin/kef-now-send", logPath: "/state/kef-now/kef-now.log"
  }, o.paths)
  return ports
}

module.exports = { fakePorts }
