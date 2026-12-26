// A test clock that runs `ms` further. TestScheduler.flush() would never
// end: a connected speaker is polled for ever.
const assert = require("node:assert/strict")
const { TestScheduler } = require("rxjs/testing")

function clock() {
  const scheduler = new TestScheduler(assert.deepEqual)
  scheduler.maxFrames = Infinity
  const wait = (ms) => {
    const end = scheduler.now() + ms
    while (scheduler.actions.length > 0 && scheduler.actions[0].delay <= end) {
      const action = scheduler.actions.shift()
      scheduler.frame = action.delay
      action.execute(action.state, action.delay)
    }
    scheduler.frame = end
  }
  return { scheduler, wait }
}

module.exports = { clock }
