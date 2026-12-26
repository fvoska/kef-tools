// Quiet PC fans around whole calibration runs; bin/kef-now-fans is pretend.
const test = require("node:test")
const assert = require("node:assert/strict")
const Rx = require("rxjs")
const { E } = require("../../core/events.js")
const { eqView } = require("../../core/eq/view.js")
const { settingsView, PROBLEMS } = require("../../core/tune/fans-view.js")
const { wanted } = require("../../core/effects/fans.js")
const { setup, MINUTE } = require("../helpers/calibration.js")
const strings = require("../../i18n/en.json")

const chosen = { "nct6797:2": { name: "Water cooler", mode: "min", percent: 30 }, "nct6797:3": { name: "", mode: "off", percent: 30 },
  "nct6797:4": { name: "Case", mode: "keep", percent: 30 } }
const HELD = [[100, { held: ["nct6797:2", "nct6797:3"], left: [] }], [9000, { ready: true }]]

// answers: [[ms, line]]; ends: the helper stops after the last one.
function withFans(o) {
  const seen = { on: 0, args: [], asked: 0 }
  const t = setup(Object.assign({ settings: { fans: { quiet: true, chosen } } }, o.setup))
  const { lines, run } = t.ports
  t.ports.lines = (argv) => {
    if (argv[2] !== "/plugin/bin/kef-now-fans") return lines(argv)
    seen.args.push(argv.slice(3))
    return new Rx.Observable((out) => {
      seen.on++
      seen.from = t.scheduler.now()
      const all = o.answers.map(([ms, line]) => Rx.timer(ms, t.scheduler).pipe(Rx.map(() => ({ line: JSON.stringify(line) }))))
      const sub = Rx.concat(Rx.merge(...all), o.ends ? Rx.of({ code: 0 }) : Rx.NEVER).subscribe(out)
      return () => { sub.unsubscribe(); seen.on--; seen.until = t.scheduler.now() }
    })
  }
  t.ports.run = (argv, opts) => {
    if (argv[3] !== "result") return run(argv, opts)
    seen.asked++
    return Rx.timer(8000, t.scheduler).pipe(Rx.map(() => ({ code: 0, stdout: JSON.stringify(o.result || { ok: true, slow: [], full: [] }) })))
  }
  return { t, seen, texts: () => eqView(t.state()).tune.fans, notices: () => t.ports.callsTo("notify").map((c) => c.args[0]) }
}

test("only what is chosen is asked for, and nothing while the switch is off", () => {
  assert.deepEqual(wanted({ quiet: true, chosen }), ["nct6797:2=30", "nct6797:3=0"])
  assert.deepEqual(wanted({ quiet: false, chosen }), [])
  const { t, seen } = withFans({ answers: HELD, setup: { settings: { fans: { quiet: false, chosen } } } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(12 * MINUTE)
  assert.equal(t.tune().failure, null)
  assert.deepEqual([seen.args.length, seen.asked], [0, 0])
})

test("quiet before the first sweep, until the last one, and then the notice", () => {
  const { t, seen, texts, notices } = withFans({ answers: HELD })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(5000)
  assert.equal(t.tune().run.phase, "fans")
  t.wait(12 * MINUTE)
  assert.equal(t.tune().failure, null)
  assert.deepEqual(seen.args, [["quiet", "nct6797:2=30", "nct6797:3=0"]])
  assert.ok(t.sweeps[0].at > seen.from + 9000)
  assert.ok(t.sweeps[t.sweeps.length - 1].at < seen.until)
  assert.deepEqual([seen.on, seen.asked], [0, 1])
  assert.deepEqual(notices().map((n) => [n.title.key, n.body.key]), [["tune.doneTitle", "tune.doneBody"], ["fans.backTitle", "fans.notice"]])
  assert.equal(texts().note.key, "fans.notice")
  assert.equal(texts().problem, null)
})

for (const [when, ms] of [["while they slow down", 3000], ["during the sweeps", 100000]]) {
  test("stop " + when + " gives them back at once", () => {
    const { t, seen, texts } = withFans({ answers: HELD })
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(ms)
    assert.equal(seen.on, 1)
    t.send(E.UI_TUNE_CANCEL)
    assert.equal(seen.on, 0)
    t.wait(MINUTE)
    assert.equal(seen.asked, 1)
    assert.equal(t.tune().failure.error, "cancelled")
    assert.equal(texts().note.key, "fans.notice")
  })
}

test("a calibration that fails gives them back too", () => {
  const { t, seen } = withFans({ answers: HELD, setup: { settings: { fans: { quiet: true, chosen } }, sweep: () => ({ ok: false, error: "silent", text: "" }) } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(5 * MINUTE)
  assert.ok(t.tune().failure)
  assert.deepEqual([seen.on, seen.asked], [0, 1])
})

for (const [what, answers, ends] of [["missing", [[10, { error: "missing" }]], true], ["helper", [], true], ["timeout", [], false]]) {
  test("without quiet fans the calibration goes on, and says so: " + what, () => {
    const { t, seen, texts } = withFans({ answers, ends })
    t.send(E.UI_TUNE_CALIBRATE)
    t.wait(15 * MINUTE)
    assert.equal(t.tune().failure, null)
    assert.ok(t.tune().session.best >= 0)
    assert.equal(t.state().fans.last.problem, what)
    assert.deepEqual([seen.on, seen.asked, texts().note], [0, 0, null])
    assert.ok(texts().problem.key in strings)
  })
}

test("too hot halfway: the run goes on, and it says so", () => {
  const { t, texts } = withFans({ answers: HELD.concat([[120000, { early: "hot" }]]), ends: true })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(15 * MINUTE)
  assert.equal(t.tune().failure, null)
  assert.equal(texts().problem.key, "fans.problem.hot")
  assert.equal(texts().note.key, "fans.notice")
})

test("fans that did not come back are named", () => {
  const { t, texts, notices } = withFans({ answers: HELD, result: { ok: false, slow: ["nct6797:2"], full: ["nct6797:3"] } })
  t.send(E.UI_TUNE_CALIBRATE)
  t.wait(15 * MINUTE)
  assert.deepEqual(texts().problem, { key: "fans.notBack", args: ["Water cooler, #3"] })
  assert.deepEqual([notices()[1].title.key, notices()[1].body.key], ["fans.notBack", "fans.notice"])
})

test("settings.json: nonsense about a fan leaves that fan alone", () => {
  const read = (fans) => setup({ settings: { fans } }).state().settings.fans
  assert.deepEqual(read(undefined), { quiet: false, chosen: {} })
  assert.deepEqual(read({ quiet: "yes", chosen: [] }), { quiet: false, chosen: {} })
  assert.deepEqual(read({ quiet: true, chosen: { "nct6797:2": { mode: "min", percent: 900, name: 3 }, "../x:1": { mode: "off" }, "nct6797:3": { mode: "stop" }, "nct6797:4": null } }),
    { quiet: true, chosen: { "nct6797:2": { name: "", mode: "min", percent: 30 } } })
})

test("the settings: what turns, and what was chosen", () => {
  const t = setup({ settings: { fans: { quiet: true, chosen } } })
  assert.equal(settingsView(t.state()).shown, false)
  t.send(E.FANS_LISTED, { answer: { ok: true, helper: "missing", fans: [] } })
  assert.equal(settingsView(t.state()).helperText.key, "fans.install")
  t.send(E.FANS_LISTED, { answer: { ok: true, helper: "ok", fans: [{ id: "nct6797:2", connector: 2, rpm: 1264 }, { id: "nct6797:5", connector: 5, rpm: 700 }] } })
  const v = settingsView(t.state())
  assert.equal(v.helperText, null)
  assert.deepEqual(v.rows.map((r) => [r.id, r.mode, r.speed.key]), [["nct6797:2", "min", "fans.rpm"], ["nct6797:3", "off", "fans.still"],
    ["nct6797:4", "keep", "fans.still"], ["nct6797:5", "keep", "fans.rpm"]])
})

test("the fans are looked at only while the EQ window is open, and not during a run", () => {
  const t = setup({ window: false })
  const lists = () => t.ports.callsTo("run").filter((c) => c.args[0][3] === "list").length
  t.wait(MINUTE)
  assert.equal(lists(), 0)
  t.send(E.UI_EQ_OPEN)
  t.wait(10000)
  let n = lists()
  assert.ok(n >= 3, "asked " + n)
  t.send(E.UI_TUNE_MEASURE)
  t.wait(8000)
  assert.ok(t.tune().run)
  assert.equal(lists(), n)
  t.wait(5 * MINUTE)
  t.send(E.UI_EQ_CLOSE)
  n = lists()
  t.wait(MINUTE)
  assert.equal(lists(), n)
})

test("every text about the fans is there", () => {
  for (const p of PROBLEMS) assert.ok("fans.problem." + p in strings, p)
  assert.ok(strings["fans.notice"].includes("shut down the computer and turn it on again"))
})
