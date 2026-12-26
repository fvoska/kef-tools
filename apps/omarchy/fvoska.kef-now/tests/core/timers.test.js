// The timer replacement for the shell's engine (core/timers.js).
const test = require("node:test")
const assert = require("node:assert/strict")
const timers = require("../../core/timers.js")

test("a repeating timer never asks for 0 ms: QML's Timer would not fire at all", () => {
  const asked = []
  timers.installTimers({ start: (fn, ms, repeat) => { asked.push([ms, repeat]); return {} }, stop: () => {} })
  // RxJS starts every timer as a repeating one, timer(0) too.
  for (const ms of [0, undefined, -5, 0.4, 50]) timers.setInterval(() => {}, ms)
  timers.setTimeout(() => {}, 0)
  timers.installTimers(null)
  assert.deepEqual(asked, [[1, true], [1, true], [1, true], [1, true], [50, true], [0, false]])
})
