// The EQ: reading, writing the whole block safely, and what the window shows.
const test = require("node:test")
const assert = require("node:assert/strict")
const Rx = require("rxjs")
const { E } = require("../../core/events.js")
const { createStore } = require("../../core/store.js")
const { speakerEffect } = require("../../core/effects/speaker.js")
const { eqEffect } = require("../../core/effects/eq.js")
const { eqInputsEffect } = require("../../core/effects/eq-inputs.js")
const { writesEffect } = require("../../core/effects/writes.js")
const sel = require("../../core/selectors.js")
const { fakePorts } = require("../helpers/ports.js")
const { fakeSpeaker } = require("../helpers/fake-speaker.js")
const { clock } = require("../helpers/virtual-time.js")
const { tr } = require("../helpers/strings.js")

function setup(options) {
  const { scheduler, wait } = clock()
  const speaker = fakeSpeaker(scheduler, options)
  const ports = fakePorts({ now: () => scheduler.now(), http: speaker.http })
  const store = createStore(ports, { scheduler: scheduler, effects: [speakerEffect, eqEffect] })
  const send = (type, payload) => store.dispatch(Object.assign({ type: type }, payload))
  send(E.SETTINGS_READ, { text: JSON.stringify({ host: "kef.local" }) })
  wait(100)
  const view = () => sel.views(store.getState(), {}).eq
  const row = (id) => view().groups.flatMap((g) => g.rows).find((r) => r.id === id)
  return { speaker, store, send, wait, view, row, eq: () => store.getState().eq }
}
const opened = (options) => { const t = setup(options); t.send(E.UI_EQ_OPEN); t.wait(200); return t }

test("nothing is read until the window opens, and polling stops when it closes", () => {
  const t = setup()
  t.wait(10000)
  assert.equal(t.speaker.reads, 0)
  assert.deepEqual(t.view(), { open: false })
  t.send(E.UI_EQ_OPEN)
  t.wait(6500)
  assert.equal(t.speaker.reads, 3)
  assert.equal(t.view().ready, true)
  t.send(E.UI_EQ_CLOSE)
  t.wait(20000)
  assert.equal(t.speaker.reads, 3)
})

test("a change shows at once, and reaches the speaker with everything else kept", () => {
  const t = opened()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 1.5 } })
  assert.equal(t.row("treble").text, "+1.5 dB")
  assert.equal(t.speaker.eq.trebleAmount, 0)
  t.wait(1000)
  assert.equal(t.speaker.eq.trebleAmount, 1.5)
  assert.equal(t.speaker.eq.later, 1)
  assert.deepEqual(t.eq().pending, {})
  assert.equal(t.view().statusText, null)
})

test("KEF Connect changes one field while we write another: both stay", () => {
  const t = opened()
  t.speaker.eq = Object.assign({}, t.speaker.eq, { wallMode: true })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: -1 } })
  t.wait(1000)
  assert.equal(t.speaker.eq.wallMode, true)
  assert.equal(t.speaker.eq.trebleAmount, -1)
  assert.equal(t.row("wall").on, true)
})

test("a change made in KEF Connect shows within the poll time", () => {
  const t = opened()
  t.speaker.eq = Object.assign({}, t.speaker.eq, { bassExtension: "extra" })
  t.wait(3200)
  assert.equal(t.row("bass").value, "extra")
})

test("dragging sends few writes and ends on the last value", () => {
  const t = opened()
  for (let i = 1; i <= 40; i++) { t.send(E.UI_EQ_SET, { values: { deskMode: true, deskModeSetting: -i / 4 } }); t.wait(16) }
  t.wait(1500)
  assert.equal(t.speaker.eq.deskModeSetting, -10)
  assert.ok(t.speaker.eqWrites.length <= 5, "writes: " + t.speaker.eqWrites.length)
})

test("a refused write says so and shows the speaker's value again", () => {
  const t = opened({ refuse: 500 })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(1000)
  assert.equal(t.row("treble").value, 0)
  assert.deepEqual(t.view().statusText, { key: "eq.writeFailed", args: ["HTTP 500 no"] })
})

test("a write the speaker takes but never applies is a failure", () => {
  const t = opened({ applyMs: 1e9 })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(4000)
  assert.equal(t.row("treble").value, 0)
  assert.equal(t.view().problem, true)
  assert.deepEqual(t.view().statusText.args, ["the speaker did not take trebleAmount"])
})

test("a speaker that loses some of many changes: they are sent again until they stay", () => {
  const t = opened({ losesMany: true })
  const values = { trebleAmount: 1.75, wallMode: true, bassExtension: "less", subwooferCount: 1, subwooferGain: 5, subOutLPFreq: 120, highPassMode: false, highPassModeFreq: 95, deskModeSetting: -2 }
  t.send(E.UI_EQ_SET, { values })
  t.wait(6000)
  assert.equal(t.eq().error, "")
  for (const k in values) assert.equal(t.speaker.eq[k], values[k], k)
  assert.equal(t.speaker.eqWrites.length, 3)
  // One field is sent once, and is done at once.
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 0 } })
  t.wait(400)
  assert.deepEqual([t.speaker.eqWrites.length, t.eq().writing], [4, false])
})

test("the older format is found and written with list positions", () => {
  const t = opened({ version: 1, eq: { trebleAmount: 8, deskModeSetting: 14, wallModeSetting: 20, balance: 30, highPassModeFreq: 9, subOutLPFreq: 8, subwooferGain: 10 } })
  assert.equal(t.row("treble").value, 0)
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 3 } })
  t.wait(1000)
  assert.equal(t.speaker.eq.trebleAmount, 16)
  assert.equal(t.row("treble").value, 3)
})

test("a speaker without an EQ path we know: a message, no controls", () => {
  const t = opened({ version: 0 })
  assert.equal(t.view().ready, false)
  assert.deepEqual(t.view().statusText, { key: "eq.missing", args: ["HTTP 500"] })
})

test("reset puts back the EQ from when the window opened", () => {
  const t = opened({ eq: { trebleAmount: -1 } })
  assert.equal(t.view().canReset, false)
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2, wallMode: true } })
  t.wait(1000)
  assert.equal(t.view().canReset, true)
  t.send(E.UI_EQ_RESET)
  t.wait(1000)
  assert.equal(t.speaker.eq.trebleAmount, -1)
  assert.equal(t.speaker.eq.wallMode, false)
  assert.equal(t.view().canReset, false)
})

test("the ranges are the speaker's when it gives them", () => {
  const t = opened({ rows: [{ name: "trebleAmount", descriptor: { range: { min: -2, max: 2, step: 0.5 } } }] })
  assert.deepEqual([t.row("treble").from, t.row("treble").to, t.row("treble").step], [-2, 2, 0.5])
  assert.equal(t.row("desk").from, -10)
})

test("dB values are sent with a decimal point", () => {
  const t = opened()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 1 } })
  t.wait(1000)
  assert.match(t.speaker.bodies[0], /"trebleAmount":1\.0/)
  assert.match(t.speaker.bodies[0], /"deskModeSetting":-3\.0/)
})

test("the user's assumptions apply while running", () => {
  const t = setup()
  t.send(E.ASSUMPTIONS_READ, { text: '{"eqPathV2": "kef:other"}' })
  t.send(E.UI_EQ_OPEN)
  t.wait(200)
  assert.equal(t.view().ready, false)
})

// ------------------------------------------------- firmware that wants signed changes

const withHelper = (options, settings) => {
  const { scheduler, wait } = clock()
  const speaker = fakeSpeaker(scheduler, options)
  const ports = fakePorts({ now: () => scheduler.now(), http: speaker.http, run: (argv, opts) => speaker.send(opts) })
  const store = createStore(ports, { scheduler, effects: [speakerEffect, eqEffect, writesEffect, eqInputsEffect] })
  const send = (type, payload) => store.dispatch(Object.assign({ type }, payload))
  send(E.SETTINGS_READ, { text: JSON.stringify(Object.assign({ host: "kef.local" }, settings)) })
  send(E.UI_EQ_OPEN)
  wait(500)
  return { speaker, ports, send, wait, state: () => store.getState(), eqState: () => store.getState().eq, view: () => sel.views(store.getState(), {}).eq }
}
const plainWrites = (t) => t.ports.callsTo("http").filter((c) => c.args[0].method === "POST" && /setData/.test(c.args[0].url)).length

test("a change that is refused with 401 goes signed, and the next one at once", () => {
  const t = withHelper({ signed: "eq" })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(1500)
  assert.equal(t.speaker.eq.trebleAmount, 2)
  assert.equal(t.view().problem, false)
  assert.equal(plainWrites(t), 1)
  t.send(E.UI_EQ_SET, { values: { deskMode: true } })
  t.wait(1500)
  assert.deepEqual([t.speaker.eq.trebleAmount, t.speaker.eq.deskMode], [2, true])
  assert.equal(plainWrites(t), 1)
  // It names itself once, and sends the EQ as the plain way does.
  assert.deepEqual(t.speaker.signedBodies.map((b) => b.register), [true, false])
  assert.match(t.speaker.signedBodies[0].body, /^\{"path":"kef:eqProfile\/v2","roles":"value".*"trebleAmount":2\.0/)
  assert.deepEqual(t.ports.callsTo("run")[0].args[0], ["python3", "-I", "/plugin/bin/kef-now-send"])
})

test("what the speaker still takes the plain way is not signed", () => {
  const t = withHelper({ signed: "eq" })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(1500)
  t.send(E.UI_VOLUME_SET, { value: 22 })
  t.wait(500)
  assert.equal(t.speaker.volume, 22)
  assert.equal(t.speaker.signedBodies.length, 1)
})

test("a speaker that refuses every plain change: it connects, and the volume works", () => {
  const t = withHelper({ signed: "all" })
  assert.equal(t.state().speaker.connection, "connected")
  t.send(E.UI_VOLUME_SET, { value: 22 })
  t.wait(1000)
  assert.equal(t.speaker.volume, 22)
  assert.equal(t.state().speaker.volume, 22)
})

test("refused signed too, or no secure connection: it says why, and tries the plain way again", () => {
  const no = withHelper({ signed: "eq", signedAnswer: { ok: false, status: 401, text: "signed, and still refused" } })
  no.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  no.wait(1500)
  assert.deepEqual(no.view().statusText, { key: "eq.writeFailed", args: ["HTTP 401 signed, and still refused"] })
  const t = withHelper({ signed: "eq", signedAnswer: { ok: false, status: 0, text: "no secure connection to 1.2.3.4:4430" } })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(1500)
  assert.deepEqual(t.view().statusText.args, ["HTTP 401 no secure connection to 1.2.3.4:4430"])
  t.speaker.signed = ""
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 1 } })
  t.wait(1500)
  assert.equal(t.speaker.eq.trebleAmount, 1)
})

test("without the helper (no Python) the refusal itself shows", () => {
  const { scheduler, wait } = clock()
  const speaker = fakeSpeaker(scheduler, { signed: "eq" })
  const http = require("../../core/speaker-http.js")
  for (const run of [() => Rx.of({ code: -1, stdout: "" }), () => { throw new Error("no process") }, () => Rx.EMPTY, () => Rx.of({ code: 0, stdout: "null" })]) {
    let got = null
    http.setData(fakePorts({ http: speaker.http, run }), "kef.local", "kef:eqProfile/v2", "value", {}).subscribe((r) => { got = r })
    wait(1000)
    assert.equal(got.status, 401)
    assert.match(got.text, /Forbidden/)
  }
})

// ------------------------------------------------- KEF Connect's profiles on the speaker

const EXPERT = { profileId: "e1", profileName: "Expert", trebleAmount: 0 }
const CINEMA = { profileId: "c1", profileName: "Cinema", trebleAmount: -2, bassExtension: "extra", dialogueMode: true, isExpertMode: false }
// sameEq off, unless given: each input has its own.
const withInputs = (options, settings) => withHelper(Object.assign({ eq: Object.assign({}, EXPERT), signed: "eq",
  inputs: { wifi: CINEMA, tv: CINEMA, usb: EXPERT, optical: { profileId: "", profileName: "" }, analog: EXPERT } }, options), Object.assign({ sameEq: false }, settings))
const theirs = (t) => t.view().speakerProfiles.map((p) => [p.plainName, p.inputs.join(), p.active])

test("the profiles of the speaker's inputs are listed, the one that is on first", () => {
  const t = withInputs()
  assert.deepEqual(theirs(t), [["Expert", "usb,analog", true], ["Cinema", "wifi,tv", false], ["", "optical", false]])
  assert.equal(tr(t.view().speakerProfiles[1].detail), "Used by Network, HDMI")
  assert.equal(tr(t.view().speakerProfiles[2].name), "Without a name")
})

test("using one writes all of it, with its name and what we do not know, and undo brings the other back", () => {
  const t = withInputs()
  t.send(E.UI_EQ_LOAD, { raw: t.view().speakerProfiles[1].raw })
  assert.equal(t.view().groups.flatMap((g) => g.rows).find((r) => r.id === "treble").value, -2)
  t.wait(1500)
  const eq = t.speaker.eq
  assert.deepEqual([eq.profileId, eq.profileName, eq.trebleAmount, eq.bassExtension, eq.dialogueMode, eq.isExpertMode], ["c1", "Cinema", -2, "extra", true, false])
  assert.equal(t.view().problem, false)
  // This input has it now, also in the list, which the speaker has not saved yet.
  assert.deepEqual(theirs(t), [["Cinema", "wifi,tv,usb", true], ["", "optical", false], ["Expert", "analog", false]])
  assert.equal(t.view().canReset, true)
  t.send(E.UI_EQ_RESET)
  t.wait(1500)
  assert.deepEqual([t.speaker.eq.profileId, t.speaker.eq.trebleAmount, t.speaker.eq.dialogueMode], ["e1", 0, false])
  assert.equal(t.view().canReset, false)
})

test("a change made right after choosing a profile is kept, on top of it", () => {
  const t = withInputs()
  t.send(E.UI_EQ_LOAD, { raw: t.view().speakerProfiles[1].raw })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 1 }, byHand: true })
  t.wait(2500)
  assert.deepEqual([t.speaker.eq.profileId, t.speaker.eq.trebleAmount, t.speaker.eq.bassExtension], ["c1", 1, "extra"])
  assert.equal(t.eqState().load, null)
})

test("a change to the profile that is on shows for all of its inputs", () => {
  const t = withInputs()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(1500)
  assert.equal(t.view().speakerProfiles[0].values.trebleAmount, 2)
  assert.deepEqual(theirs(t)[0], ["Expert", "usb,analog", true])
})

test("another input: its own profile is on, and the list follows", () => {
  const t = withInputs()
  t.send(E.UI_SOURCE_SELECT, { raw: "tv" })
  t.wait(1500)
  assert.deepEqual(theirs(t)[0], ["Cinema", "wifi,tv", true])
  assert.equal(t.view().canReset, false)
})

test("a refused profile: it says so, and the old one still shows", () => {
  const t = withInputs({ signedAnswer: { ok: false, status: 401, text: "no" } })
  t.send(E.UI_EQ_LOAD, { raw: t.view().speakerProfiles[1].raw })
  t.wait(1500)
  assert.equal(t.view().statusText.key, "eq.writeFailed")
  assert.equal(theirs(t)[0][0], "Expert")
  assert.equal(t.view().canReset, false)
})

test("a speaker that keeps no profiles, or gives nonsense, shows none", () => {
  assert.deepEqual(withInputs({ inputs: undefined }).view().speakerProfiles, [])
  const profile = require("../../core/eq/profile.js")
  for (const json of [null, {}, { rows: 3 }, { rows: [null, 4, { path: 1 }, { path: "p/usb" }, { path: "p/a/b", value: {} }, { path: "q/usb", value: { type: "x", x: { trebleAmount: 1 } } }] }])
    assert.deepEqual(profile.parseInputs(json, "p"), [])
})

// ------------------------------------------------- the same EQ for all inputs

const everywhere = (options) => withInputs(options, { sameEq: true })
const onInputs = (t, field) => Object.values(t.speaker.inputs).map((p) => p[field])
const kept = (t) => t.state().profiles.list.map((p) => [p.name, p.values.trebleAmount])

test("opening the window copies nothing, but says who has another EQ", () => {
  const t = everywhere()
  t.wait(60000)
  assert.equal(t.speaker.inputWrites, undefined)
  assert.equal(t.speaker.eqWrites.length, 0)
  const v = t.view().allInputs
  assert.deepEqual([v.on, v.others, v.canCopy], [true, ["wifi", "tv"], true])
  assert.match(tr(v.text), /^Still with another EQ: Network, HDMI\./)
})

test("a change goes to every input a moment later, once, and what they had is kept", () => {
  const t = everywhere()
  for (const v of [0.5, 1, 1.5, 2]) { t.send(E.UI_EQ_SET, { values: { trebleAmount: v } }); t.wait(300) }
  t.wait(4000)
  assert.deepEqual(t.speaker.inputWrites.sort(), ["analog", "optical", "tv", "wifi"])
  for (const k of ["wifi", "tv", "optical", "analog"]) {
    const p = t.speaker.inputs[k]
    assert.deepEqual([p.trebleAmount, p.profileId, p.profileName, p.bassExtension], [2, "e1", "Expert", "standard"], k)
  }
  // Cinema was on two inputs: kept once. The unnamed one was lost too; Expert was not.
  assert.deepEqual(kept(t), [["EQ (Optical)", 0], ["Cinema (Network, HDMI)", -2]])
  assert.deepEqual(theirs(t), [["Expert", "wifi,tv,usb,optical,analog", true]])
  assert.equal(tr(t.view().allInputs.text), "What you set here, a profile or a calibration goes to every input.")
  // Next time nothing is new to keep.
  t.send(E.UI_EQ_SET, { values: { trebleAmount: -1 } })
  t.wait(4000)
  assert.ok(onInputs(t, "trebleAmount").filter((x) => x === -1).length >= 4)
  assert.equal(kept(t).length, 2)
})

// As on an LSX II LT (2.2.91, 2026-12-26): four inputs without a name, two of
// them with settings of their own.
const NONAME = { profileId: "", profileName: "" }
const unnamed = () => ({ usb: NONAME, analog: NONAME, coaxial: NONAME,
  bluetooth: Object.assign({ trebleAmount: 1.75, wallMode: true }, NONAME), tv: Object.assign({ trebleAmount: 1.5 }, NONAME) })

test("profiles without a name are not one profile: only the same settings are listed together", () => {
  const t = withInputs({ inputs: Object.assign(unnamed(), { usb: EXPERT }) })
  assert.deepEqual(theirs(t), [["Expert", "usb", true], ["", "analog,coaxial", false], ["", "bluetooth", false], ["", "tv", false]])
})

test("the EQ that is on has no name: what the other unnamed inputs lose is kept", () => {
  const t = everywhere({ eq: NONAME, inputs: unnamed() })
  assert.deepEqual(t.view().allInputs.others, ["bluetooth", "tv"])
  t.send(E.UI_EQ_SET, { values: { trebleAmount: -1 } })
  t.wait(4000)
  assert.deepEqual(onInputs(t, "trebleAmount").slice(1), [-1, -1, -1, -1])
  assert.deepEqual(kept(t).map((k) => k[1]).sort(), [0, 1.5, 1.75])
})

test("every input sounds the same when it is selected", () => {
  const t = everywhere()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(4000)
  for (const raw of ["tv", "optical", "wifi", "usb"]) {
    t.send(E.UI_SOURCE_SELECT, { raw })
    t.wait(3000)
    assert.deepEqual([t.speaker.source, t.speaker.eq.trebleAmount], [raw, 2])
  }
})

test("the input is changed before the copy is done: that one gets it too", () => {
  for (let at = 0; at < 3000; at += 70) {
    const t = everywhere()
    t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
    t.wait(500)
    t.wait(at)
    t.send(E.UI_SOURCE_SELECT, { raw: "tv" })
    t.wait(6000)
    assert.deepEqual([t.speaker.source, t.speaker.eq.trebleAmount], ["tv", 2], "at " + at)
    assert.deepEqual(["wifi", "optical"].map((k) => t.speaker.inputs[k].trebleAmount), [2, 2], "at " + at)
  }
})

test("a KEF Connect profile that is chosen goes to every input as well", () => {
  const t = everywhere()
  t.send(E.UI_EQ_LOAD, { raw: t.view().speakerProfiles[1].raw })
  t.wait(5000)
  assert.deepEqual(["wifi", "tv", "optical", "analog"].map((k) => [t.speaker.inputs[k].profileName, t.speaker.inputs[k].dialogueMode]), Array(4).fill(["Cinema", true]))
})

test("switched off nothing is copied; switched on it is at once; and there is a button", () => {
  const t = withInputs()
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(5000)
  assert.equal(t.speaker.inputWrites, undefined)
  assert.match(tr(t.view().allInputs.text), /^What you set here is only for USB, Aux/)
  t.send(E.UI_SETTINGS_CHANGED, { patch: { sameEq: true } })
  t.wait(3000)
  assert.equal(t.speaker.inputs.tv.trebleAmount, 2)
  const b = withInputs()
  b.send(E.UI_EQ_SAME)
  b.wait(3000)
  assert.equal(b.speaker.inputs.tv.profileName, "Expert")
})

test("an input that does not take it is named, in the window and in the log", () => {
  const t = everywhere({ stuckInputs: true })
  t.send(E.UI_EQ_SET, { values: { trebleAmount: 2 } })
  t.wait(5000)
  assert.match(tr(t.view().allInputs.error), /^Not every input has this EQ: .*tv: the speaker did not take it/)
  assert.equal(t.speaker.eq.trebleAmount, 2)
})

test("a speaker with one EQ, or the older format: no switch, and nothing is tried", () => {
  for (const options of [{ inputs: undefined }, { inputs: undefined, version: 1 }]) {
    const t = everywhere(options)
    t.send(E.UI_EQ_SET, { values: { bassExtension: "extra" } })
    t.wait(5000)
    assert.equal(t.view().allInputs, null)
    assert.equal(t.speaker.inputWrites, undefined)
  }
})
