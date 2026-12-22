// Smoke test of the bundle (build/kef-core.js, not core/): the timer shim,
// createStore with every default effect, and the views, as Service.qml uses
// them. Run `make omarchy-bundle` after a change in core/.
const test = require("node:test")
const assert = require("node:assert/strict")
const KefCore = require("../../build/kef-core.js")
const { fakePorts } = require("../helpers/ports.js")

const E = KefCore.E

// A timer host (Service.qml timerHost) on a clock the test moves.
function fakeTimerHost() {
  let now = 0
  let seq = 0
  const timers = new Map()
  return {
    start(fn, ms, repeat) {
      const id = ++seq
      timers.set(id, { fn: fn, ms: ms, at: now + ms, repeat: repeat })
      return id
    },
    stop(id) { timers.delete(id) },
    // Runs every timer due within `ms`, in time order.
    advance(ms) {
      const end = now + ms
      for (;;) {
        let id = null
        let next = null
        for (const [k, t] of timers) if (t.at <= end && (next === null || t.at < next.at)) { id = k; next = t }
        if (next === null) break
        now = next.at
        if (next.repeat) next.at = now + Math.max(1, next.ms)
        else timers.delete(id)
        next.fn()
      }
      now = end
    },
    now: () => now
  }
}

const ok = (json) => ({ ok: true, status: 200, json: json, text: JSON.stringify(json), dateMs: NaN })

test("the bundle's timers throw until installTimers() is called", () => {
  assert.throws(() => KefCore.Rx.timer(10).subscribe(), /installTimers\(\) not called/)
})

test("the bundle: settings/read with a host, the subscribe answered: card and bar are connected", () => {
  const host = fakeTimerHost()
  KefCore.installTimers(host)
  const ports = fakePorts({ now: host.now })
  const store = KefCore.createStore(ports)
  let views = null
  const sub = store.views$.subscribe((v) => { views = v })
  assert.equal(views.card.live, false)

  store.dispatch({ type: E.LOG_LOADED, text: "" })
  store.dispatch({ type: E.SETTINGS_READ, text: JSON.stringify({ host: "kef.local" }) })
  host.advance(10)
  const subscribe = ports.open("http").find((c) => c.args[0].url === "http://kef.local:80/api/event/modifyQueue")
  assert.ok(subscribe, "a subscribe request to the speaker")
  assert.equal(views.card.live, false)

  ports.answer("http", (req) => req.url.indexOf("/api/event/modifyQueue") >= 0, ok("q1"))
  host.advance(10)
  assert.equal(store.getState().speaker.connection, "connected")
  assert.equal(views.card.live, true)
  assert.equal(views.bar.live, true)
  assert.ok(ports.open("http").some((c) => c.args[0].url.indexOf("/api/event/pollQueue?queueId=q1") >= 0), "a long poll")

  // The log is written after its delay; nothing went to warn.
  host.advance(2000)
  assert.ok(ports.callsTo("saveLog").length >= 1)
  assert.deepEqual(ports.callsTo("warn").map((c) => c.args[0]), [])

  sub.unsubscribe()
  store.dispose()
})
