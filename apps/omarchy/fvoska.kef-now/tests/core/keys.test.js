// The keys effect: the keyboard's keys are taken while the speaker can take
// them, and given back to Omarchy otherwise.
const test = require("node:test")
const assert = require("node:assert/strict")
const { BehaviorSubject, Subject } = require("rxjs")
const { E } = require("../../core/events.js")
const { initialState } = require("../../core/reducer.js")
const { keysEffect } = require("../../core/effects/keys.js")
const { fakePorts } = require("../helpers/ports.js")

const state = (connection, status) => {
  const s = initialState()
  return Object.assign({}, s, { speaker: Object.assign({}, s.speaker, { connection, status }) })
}
const call = (on) => ["hyprctl", "eval", "if kef_now_keys then kef_now_keys(" + on + ") end"]

function setup(first) {
  const event$ = new Subject()
  const state$ = new BehaviorSubject(first)
  const ports = fakePorts()
  const out = []
  const sub = keysEffect(event$, state$, ports).subscribe((e) => out.push(e))
  return { event$, state$, ports, out, sub, argvs: () => ports.callsTo("run").map((c) => c.args[0]) }
}

test("no speaker yet: the keys are left to Omarchy", () => {
  const t = setup(initialState())
  assert.deepEqual(t.argvs(), [call(false)])
})

test("taken when the speaker is on, given back in standby and when it is lost", () => {
  const t = setup(state("connecting", ""))
  t.state$.next(state("connected", "powerOn"))
  t.state$.next(state("connected", "standby"))
  t.state$.next(state("connected", "powerOn"))
  t.state$.next(state("reconnecting", "powerOn"))
  assert.deepEqual(t.argvs(), [call(false), call(true), call(false), call(true), call(false)])
})

test("other state changes run nothing", () => {
  const t = setup(state("connected", "powerOn"))
  t.state$.next(state("connected", "powerOn"))
  assert.equal(t.argvs().length, 1)
})

test("a Hyprland reload gives the same answer again; other events do not", () => {
  const t = setup(state("connected", "powerOn"))
  t.event$.next({ type: E.LOG_SAVED, ok: true })
  t.event$.next({ type: E.HYPR_RELOADED })
  assert.deepEqual(t.argvs(), [call(true), call(true)])
})

test("the result is logged; a Lua error (exit code 0) is a warning", () => {
  const t = setup(state("connected", "powerOn"))
  t.ports.answer("run", () => true, { code: 0, stdout: "ok\n" })
  t.event$.next({ type: E.HYPR_RELOADED })
  t.ports.answer("run", () => true, { code: 0, stdout: "error: boom\n" })
  assert.deepEqual(t.out, [
    { type: E.LOG_LINE, level: "info", text: "keys: taken for the speaker" },
    { type: E.LOG_LINE, level: "warn", text: "keys: hyprctl failed: error: boom" }
  ])
})
