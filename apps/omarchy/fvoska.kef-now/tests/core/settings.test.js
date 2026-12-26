// Settings slice (reducer) and the save effect. Today's behavior: Service.qml
// applySettings / saveSettings / mkdirProc.
const test = require("node:test")
const assert = require("node:assert/strict")
const { of, EMPTY } = require("rxjs")
const { TestScheduler } = require("rxjs/testing")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")
const { createStore } = require("../../core/store.js")
const { settingsEffect } = require("../../core/effects/settings.js")
const { fakePorts } = require("../helpers/ports.js")

const read = (obj) => reduce(initialState(), { type: E.SETTINGS_READ, text: typeof obj === "string" ? obj : JSON.stringify(obj) }).settings

const defaults = {
  loaded: true, host: "", volumeStep: 2, limitMin: -1, limitMax: -1, cliamp: true, barCover: true,
  mass: { url: "", player: "" }, roon: { enabled: false, address: "", zone: "", mediaZone: "" },
  calibration: { mic: "", output: "", file: "", target: "harman", sub: true, volume: -1 }, sameEq: true, fans: { quiet: false, chosen: {} }, savedText: ""
}

test("initial settings are the defaults, not loaded", () => {
  assert.deepEqual(initialState().settings, Object.assign({}, defaults, { loaded: false }))
})

test("settings/read with the README example", () => {
  const s = read('{ "host": "192.168.1.22", "volumeStep": 2, "limitMin": -1, "limitMax": -1, "cliamp": true, "barCover": true }')
  assert.deepEqual(s, Object.assign({}, defaults, { host: "192.168.1.22" }))
})

test("settings/read: invalid host is empty, valid host is trimmed", () => {
  assert.equal(read({ host: "bad host!" }).host, "")
  assert.equal(read({ host: 42 }).host, "")
  assert.equal(read({ host: "  kef.local " }).host, "kef.local")
})

test("settings/read: volumeStep goes through Model.clampStep", () => {
  assert.equal(read({}).volumeStep, 2)
  assert.equal(read({ volumeStep: 100 }).volumeStep, 10)
  assert.equal(read({ volumeStep: 0 }).volumeStep, 1)
  assert.equal(read({ volumeStep: "x" }).volumeStep, 2)
  assert.equal(read({ volumeStep: 5 }).volumeStep, 5)
})

test("settings/read: negative or non-number limits are -1, others rounded", () => {
  const s = read({ limitMin: -5, limitMax: "70" })
  assert.equal(s.limitMin, -1)
  assert.equal(s.limitMax, -1)
  const t = read({ limitMin: 10.4, limitMax: 69.6 })
  assert.equal(t.limitMin, 10)
  assert.equal(t.limitMax, 70)
})

test("settings/read: cliamp and barCover are true unless false", () => {
  assert.equal(read({}).cliamp, true)
  assert.equal(read({ cliamp: 0 }).cliamp, true)
  assert.equal(read({ cliamp: false }).cliamp, false)
  assert.equal(read({ barCover: false }).barCover, false)
  assert.equal(read({ barCover: "no" }).barCover, true)
})

test("settings/read: Music Assistant url is trimmed, loses trailing /, kept only if valid", () => {
  assert.equal(read({ musicAssistant: { url: " http://ma.local:8095/ " } }).mass.url, "http://ma.local:8095")
  assert.equal(read({ musicAssistant: { url: "http://ma.local//" } }).mass.url, "http://ma.local")
  assert.equal(read({ musicAssistant: { url: "http://ma.local/path" } }).mass.url, "")
  assert.equal(read({ musicAssistant: { url: "ftp://ma.local" } }).mass.url, "")
})

test("settings/read: Roon enabled only if true, address only if valid", () => {
  assert.equal(read({ roon: { enabled: "yes" } }).roon.enabled, false)
  assert.equal(read({ roon: { enabled: true } }).roon.enabled, true)
  assert.equal(read({ roon: { address: " core.local:9331 " } }).roon.address, "core.local:9331")
  assert.equal(read({ roon: { address: "core.local:99999" } }).roon.address, "")
  assert.equal(read({ roon: "on" }).roon.enabled, false)
})

test("settings/read: Roon zone and MA player are sliced to 200", () => {
  const long = "z".repeat(250)
  const s = read({ roon: { zone: long }, musicAssistant: { player: long } })
  assert.equal(s.roon.zone.length, 200)
  assert.equal(s.mass.player.length, 200)
  assert.equal(read({ roon: { zone: 7 } }).roon.zone, "")
})

test("settings/read: invalid JSON gives the defaults, loaded", () => {
  assert.deepEqual(read("{ not json"), defaults)
  assert.deepEqual(read("null"), defaults)
  assert.deepEqual(read("[1,2]"), defaults)
  assert.deepEqual(read(""), defaults)
})

test("settings/read with the same values keeps the same settings object", () => {
  const a = reduce(initialState(), { type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  const b = reduce(a, { type: E.SETTINGS_READ, text: '{"host":"kef.local","volumeStep":2}' })
  assert.equal(b, a)
})

test("settings/missing gives the defaults, loaded", () => {
  assert.deepEqual(reduce(initialState(), { type: E.SETTINGS_MISSING }).settings, defaults)
})

const change = (state, patch) => reduce(state, { type: E.UI_SETTINGS_CHANGED, patch: patch }).settings

test("ui/settingsChanged: an invalid host is rejected, host unchanged", () => {
  const st = reduce(initialState(), { type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  assert.equal(change(st, { host: "bad host!" }).host, "kef.local")
  assert.equal(change(st, { host: " 10.0.0.5 " }).host, "10.0.0.5")
  assert.equal(change(st, { host: "" }).host, "")
})

test("ui/settingsChanged: fields use the read rules; nested objects merge", () => {
  const st = reduce(initialState(), { type: E.SETTINGS_READ,
    text: JSON.stringify({ musicAssistant: { url: "http://ma.local", player: "p1" }, roon: { address: "core.local", zone: "z1" } }) })
  const s = change(st, { volumeStep: 99, limitMin: -3, limitMax: 80.2, cliamp: false, barCover: false,
    mass: { url: "http://other:8095/" }, roon: { enabled: true } })
  assert.equal(s.volumeStep, 10)
  assert.equal(s.limitMin, -1)
  assert.equal(s.limitMax, 80)
  assert.equal(s.cliamp, false)
  assert.equal(s.barCover, false)
  assert.deepEqual(s.mass, { url: "http://other:8095", player: "p1" })
  assert.deepEqual(s.roon, { enabled: true, address: "core.local", zone: "z1", mediaZone: "" })
  assert.equal(s.loaded, true)
})

test("ui/settingsChanged: invalid MA url or Roon address leaves the old value", () => {
  const st = reduce(initialState(), { type: E.SETTINGS_READ,
    text: JSON.stringify({ musicAssistant: { url: "http://ma.local" }, roon: { address: "core.local" } }) })
  const s = change(st, { mass: { url: "nope" }, roon: { address: "a b" } })
  assert.equal(s.mass.url, "http://ma.local")
  assert.equal(s.roon.address, "core.local")
  assert.equal(change(st, { mass: { url: "" } }).mass.url, "")
})

test("ui/settingsChanged with no real change keeps the same state", () => {
  const st = reduce(initialState(), { type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  assert.equal(reduce(st, { type: E.UI_SETTINGS_CHANGED, patch: { host: "kef.local" } }), st)
  assert.equal(reduce(st, { type: E.UI_SETTINGS_CHANGED, patch: { host: "bad host!" } }), st)
})

// ------------------------------------------------------------ save effect

function setup() {
  const scheduler = new TestScheduler(assert.deepEqual)
  const ports = fakePorts({ saveSettings: () => of(true) })
  const store = createStore(ports, { scheduler: scheduler })
  const at = (ms, fn) => scheduler.schedule(fn, ms)
  return { scheduler, ports, store, at }
}

const savedTexts = (ports) => ports.callsTo("saveSettings").map((c) => c.args[0])

test("ui/settingsChanged saves once, 200 ms later, in today's file format", () => {
  const { scheduler, ports, store, at } = setup()
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  const times = []
  const orig = ports.saveSettings
  ports.saveSettings = function (t) { times.push(scheduler.now()); return orig(t) }
  at(0, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 4 } }))
  at(50, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { roon: { zone: "z9" } } }))
  at(199, () => assert.equal(savedTexts(ports).length, 0))
  scheduler.flush()
  assert.deepEqual(times, [250])
  const text = savedTexts(ports)[0]
  assert.equal(text, JSON.stringify({
    host: "kef.local", volumeStep: 4, limitMin: -1, limitMax: -1, cliamp: true, barCover: true,
    musicAssistant: { url: "", player: "" },
    roon: { enabled: false, address: "", zone: "z9", mediaZone: "" },
    calibration: { mic: "", output: "", file: "", target: "harman", sub: true, volume: -1 },
    sameEq: true,
    fans: { quiet: false, chosen: {} }
  }, null, 2) + "\n")
  // Key order is today's, exactly.
  assert.deepEqual(Object.keys(JSON.parse(text)),
    ["host", "volumeStep", "limitMin", "limitMax", "cliamp", "barCover", "musicAssistant", "roon", "calibration", "sameEq", "fans"])
})

test("a save result comes back as settings/saved", () => {
  const scheduler = new TestScheduler(assert.deepEqual)
  const seen = []
  const watch = (event$) => { event$.subscribe((e) => seen.push(e)); return EMPTY }
  const store = createStore(fakePorts({ saveSettings: () => of(true) }),
    { scheduler: scheduler, effects: [settingsEffect, watch] })
  store.dispatch({ type: E.SETTINGS_MISSING })
  scheduler.flush()
  assert.deepEqual(seen.map((e) => e.type), [E.SETTINGS_MISSING, E.SETTINGS_SAVED])
  assert.equal(seen[1].ok, true)
  assert.equal(seen[1].text, require("../../core/slices/settings.js").toFileText(store.getState().settings))
})

test("settings/missing: defaults, loaded, and one save of the defaults", () => {
  const { scheduler, ports, store } = setup()
  store.dispatch({ type: E.SETTINGS_MISSING })
  assert.deepEqual(store.getState().settings, defaults)
  scheduler.flush()
  assert.deepEqual(savedTexts(ports).map((t) => JSON.parse(t)), [{
    host: "", volumeStep: 2, limitMin: -1, limitMax: -1, cliamp: true, barCover: true,
    musicAssistant: { url: "", player: "" }, roon: { enabled: false, address: "", zone: "", mediaZone: "" },
    calibration: { mic: "", output: "", file: "", target: "harman", sub: true, volume: -1 },
    sameEq: true,
    fans: { quiet: false, chosen: {} }
  }])
})

test("a hand edit during a pending save wins and cancels the save (Review Focus 2)", () => {
  const { scheduler, ports, store, at } = setup()
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  at(0, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { host: "10.0.0.5" } }))
  at(100, () => store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"hand.local"}' }))
  scheduler.flush()
  assert.equal(savedTexts(ports).length, 0)
  assert.equal(store.getState().settings.host, "hand.local")
})

test("the read of our own save starts no new save", () => {
  const { scheduler, ports, store, at } = setup()
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  at(0, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 3 } }))
  at(300, () => store.dispatch({ type: E.SETTINGS_READ, text: savedTexts(ports)[0] }))
  scheduler.flush()
  assert.equal(savedTexts(ports).length, 1)
  assert.equal(store.getState().settings.volumeStep, 3)
})

test("a UI change while our own save is read back is kept, and saved", () => {
  const { scheduler, ports, store, at } = setup()
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  at(0, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 3 } }))
  // The save of step 3 runs at 200; step 5 is set at 250; the file of step 3 is read at 300.
  at(250, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 5 } }))
  at(300, () => {
    const before = store.getState()
    store.dispatch({ type: E.SETTINGS_READ, text: savedTexts(ports)[0] })
    assert.equal(store.getState(), before)
  })
  scheduler.flush()
  assert.deepEqual(savedTexts(ports).map((t) => JSON.parse(t).volumeStep), [3, 5])
  assert.equal(store.getState().settings.volumeStep, 5)
})

test("a hand edit after our save still wins over a later UI change's pending save", () => {
  const { scheduler, ports, store, at } = setup()
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  at(0, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 3 } }))
  at(250, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 5 } }))
  at(300, () => store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"hand.local","volumeStep":7}' }))
  scheduler.flush()
  assert.equal(savedTexts(ports).length, 1)
  assert.equal(store.getState().settings.host, "hand.local")
  assert.equal(store.getState().settings.volumeStep, 7)
  assert.equal(store.getState().settings.savedText, "")
})

test("a save that failed is not taken as our own text: its read is a hand edit", () => {
  const scheduler = new TestScheduler(assert.deepEqual)
  const ports = fakePorts({ saveSettings: () => of(false) })
  const store = createStore(ports, { scheduler: scheduler })
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 3 } })
  scheduler.flush()
  assert.equal(store.getState().settings.savedText, "")
})

test("a save with no answer fails after 5000 ms, and the next save runs", () => {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity
  const seen = []
  const watch = (event$) => { event$.subscribe((e) => seen.push(e)); return EMPTY }
  const answers = [() => new (require("rxjs").Subject)(), () => of(true)]
  const ports = fakePorts({ saveSettings: () => answers.shift()() })
  const store = createStore(ports, { scheduler: scheduler, effects: [settingsEffect, watch] })
  const at = (ms, fn) => scheduler.schedule(fn, ms)
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  at(0, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 3 } }))
  at(1000, () => store.dispatch({ type: E.UI_SETTINGS_CHANGED, patch: { volumeStep: 4 } }))
  scheduler.flush()
  const saved = seen.filter((e) => e.type === E.SETTINGS_SAVED)
  assert.deepEqual(saved.map((e) => [e.ok, JSON.parse(e.text).volumeStep]), [[false, 3], [true, 4]])
  assert.equal(scheduler.now(), 5200)
  assert.equal(store.getState().settings.savedText, saved[1].text)
})

test("ui/settingsOpen and ui/settingsClose set ui.settingsOpen", () => {
  let st = initialState()
  assert.equal(st.ui.settingsOpen, false)
  st = reduce(st, { type: E.UI_SETTINGS_OPEN })
  assert.equal(st.ui.settingsOpen, true)
  st = reduce(st, { type: E.UI_SETTINGS_CLOSE })
  assert.equal(st.ui.settingsOpen, false)
})

// ------------------------------------------------------------ limits (Settings window)

const withLimits = (min, max, maxVolume) => {
  let s = reduce(initialState(), { type: E.SETTINGS_READ, text: JSON.stringify({ host: "kef.local", limitMin: min, limitMax: max }) })
  if (maxVolume !== undefined) s = Object.assign({}, s, { speaker: Object.assign({}, s.speaker, { maxVolume: maxVolume }) })
  return s
}
const edit = (s, which, value) => reduce(s, { type: E.UI_LIMIT_EDITED, which: which, value: value }).settings

test("ui/limitEdited keeps the lowest under the highest and both within the speaker's maximum", () => {
  const s = withLimits(10, 40, 80)
  assert.deepEqual([edit(s, "min", 50).limitMin, edit(s, "min", 50).limitMax], [39, 40])
  assert.deepEqual([edit(s, "max", 5).limitMin, edit(s, "max", 5).limitMax], [10, 11])
  assert.equal(edit(withLimits(-1, -1, 80), "max", 95).limitMax, 80)
  assert.equal(edit(s, "min", 12.4).limitMin, 12)
})

test("ui/limitEdited with -1 turns one limit off; an unknown limit changes nothing", () => {
  const s = withLimits(10, 40, 80)
  assert.deepEqual([edit(s, "min", -1).limitMin, edit(s, "min", -1).limitMax], [-1, 40])
  assert.equal(reduce(s, { type: E.UI_LIMIT_EDITED, which: "mid", value: 3 }), s)
})

test("settingsView: the field ranges of the two limits", () => {
  const sel = require("../../core/selectors.js")
  assert.deepEqual(sel.settingsView(withLimits(10, 40, 80)).limits,
    { min: 10, max: 40, minRange: { from: 0, to: 39 }, maxRange: { from: 11, to: 80 } })
  assert.deepEqual(sel.settingsView(withLimits(-1, -1, 80)).limits,
    { min: -1, max: -1, minRange: { from: 0, to: 79 }, maxRange: { from: 1, to: 80 } })
})

test("ui/limitEdited is saved as a UI change is", () => {
  const { scheduler, ports, store } = setup()
  store.dispatch({ type: E.SETTINGS_READ, text: '{"host":"kef.local"}' })
  store.dispatch({ type: E.UI_LIMIT_EDITED, which: "max", value: 60 })
  scheduler.flush()
  assert.equal(savedTexts(ports).length, 1)
  assert.equal(JSON.parse(savedTexts(ports)[0]).limitMax, 60)
})

test("settings/read: calibration keeps a full path and a known target only", () => {
  for (const [given, kept] of [[35, 35], [35.4, 35], [-3, -1], ["loud", -1], [undefined, -1]]) assert.equal(read({ calibration: { volume: given } }).calibration.volume, kept)
  const c = read({ calibration: { mic: "umik", output: 3, file: "relative.txt", target: "loud" } }).calibration
  assert.deepEqual(c, { mic: "umik", output: "", file: "", target: "harman", sub: true, volume: -1 })
  assert.equal(read({ calibration: { file: "/home/me/x.txt", target: "bk" } }).calibration.file, "/home/me/x.txt")
})
