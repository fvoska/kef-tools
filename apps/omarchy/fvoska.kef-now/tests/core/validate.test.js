// core/validate.js: the field rules the Settings window checks its drafts
// with. The same functions are the settings slice's rules.
const test = require("node:test")
const assert = require("node:assert/strict")
const validate = require("../../core/validate.js")
const KefCore = require("../../build/kef-core.js")
const { E } = require("../../core/events.js")
const { initialState, reduce } = require("../../core/reducer.js")

test("host: trimmed when valid, '' when empty, null when not valid", () => {
  assert.equal(validate.host(" 192.168.1.22 "), "192.168.1.22")
  assert.equal(validate.host("kef-lsx.local"), "kef-lsx.local")
  assert.equal(validate.host("   "), "")
  assert.equal(validate.host("bad host!"), null)
  assert.equal(validate.host("http://1.2.3.4"), null)
  assert.equal(validate.host(undefined), null)
  assert.equal(validate.host(42), null)
})

test("massUrl: trimmed, trailing slashes dropped; '' when empty; null when not valid", () => {
  assert.equal(validate.massUrl(" http://192.168.1.84:8095/ "), "http://192.168.1.84:8095")
  assert.equal(validate.massUrl("https://ma.local//"), "https://ma.local")
  assert.equal(validate.massUrl(""), "")
  assert.equal(validate.massUrl("192.168.1.84:8095"), null)
  assert.equal(validate.massUrl("http://ma.local:70000"), null)
  assert.equal(validate.massUrl(null), null)
})

test("roonAddress: trimmed, optional port; '' when empty; null when not valid", () => {
  assert.equal(validate.roonAddress(" core.local:9330 "), "core.local:9330")
  assert.equal(validate.roonAddress("192.168.1.41"), "192.168.1.41")
  assert.equal(validate.roonAddress(""), "")
  assert.equal(validate.roonAddress("core.local:0"), null)
  assert.equal(validate.roonAddress("http://core"), null)
  assert.equal(validate.roonAddress({}), null)
})

test("the settings slice keeps what the validators give and drops what they refuse", () => {
  const patch = (p) => reduce(initialState(), { type: E.UI_SETTINGS_CHANGED, patch: p }).settings
  assert.equal(patch({ host: " 10.0.0.5 " }).host, "10.0.0.5")
  assert.equal(patch({ host: "bad host!" }).host, "")
  assert.equal(patch({ mass: { url: "http://ma.local:8095/" } }).mass.url, "http://ma.local:8095")
  assert.equal(patch({ mass: { url: "ma.local" } }).mass.url, "")
  assert.equal(patch({ roon: { address: " core.local " } }).roon.address, "core.local")
  assert.equal(patch({ roon: { address: "core:99999" } }).roon.address, "")
})

test("the bundle exports the validators as KefCore.validate", () => {
  assert.equal(typeof KefCore.validate.host, "function")
  assert.equal(KefCore.validate.host("bad host!"), null)
  assert.equal(KefCore.validate.massUrl("http://ma.local/"), "http://ma.local")
  assert.equal(KefCore.validate.roonAddress("core.local:9330"), "core.local:9330")
})
