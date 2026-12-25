// The media keys zone shows in Settings only while roon-mpris.service is installed.
const test = require("node:test")
const assert = require("node:assert/strict")
const { E } = require("../../core/events.js")
const { createStore } = require("../../core/store.js")
const sel = require("../../core/selectors.js")
const { mediaServiceEffect } = require("../../core/effects/media-service.js")
const { fakePorts } = require("../helpers/ports.js")

test("asked when Settings opens; shown only when the service is enabled", () => {
  const ports = fakePorts()
  const store = createStore(ports, { effects: [mediaServiceEffect] })
  store.dispatch({ type: E.ROON_LINE, event: { event: "registered", core: { name: "Core" } }, at: 0 })
  const shown = () => sel.settingsView(store.getState()).roon.mediaZoneShown
  const open = (code, stdout) => {
    store.dispatch({ type: E.UI_SETTINGS_OPEN })
    ports.answer("run", () => true, { code, stdout })
    store.dispatch({ type: E.UI_SETTINGS_CLOSE })
    return shown()
  }
  assert.equal(ports.callsTo("run").length, 0)
  assert.equal(shown(), false)
  assert.equal(open(4, "not-found\n"), false)
  assert.equal(open(0, "enabled\n"), true)
  assert.equal(open(1, "disabled\n"), false)
  assert.equal(open(0, "enabled\n"), true)
  assert.equal(open(-1, ""), false)
  assert.deepEqual(ports.callsTo("run")[0].args[0], ["systemctl", "--user", "is-enabled", "roon-mpris.service"])
})

test("not shown while Roon is not connected", () => {
  const store = createStore(fakePorts(), { effects: [] })
  store.dispatch({ type: E.MEDIA_SERVICE_READ, enabled: true })
  assert.equal(sel.settingsView(store.getState()).roon.mediaZoneShown, false)
})
