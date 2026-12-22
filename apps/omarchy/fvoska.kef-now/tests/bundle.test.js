// tools/hoist-vars.mjs: every `var` moves to one declaration at the top of its scope.
const test = require("node:test")
const assert = require("node:assert/strict")

const hoist = async (src) => (await import("../tools/hoist-vars.mjs")).hoistVars(src)
// Compare ignoring whitespace so the tests do not depend on layout.
const flat = (s) => s.replace(/\s+/g, " ").trim()

test("var declared after use in a function is declared first", async () => {
  const out = flat(await hoist("function f(){ return g(); var g = function(){ return 1 }; }"))
  assert.match(out, /^function f\(\)\{ var g; return g\(\); g = function/)
})

test("for (var i = 0; …) becomes for (i = 0; …)", async () => {
  const out = flat(await hoist("function f(){ for (var i = 0; i < 3; i++) {} }"))
  assert.match(out, /var i;/)
  assert.match(out, /for \(i = 0; i < 3; i\+\+\)/)
})

test("for (var k in o) becomes for (k in o)", async () => {
  const out = flat(await hoist("function f(o){ for (var k in o) { use(k) } }"))
  assert.match(out, /var k;/)
  assert.match(out, /for \(k in o\)/)
})

test("several declarators: initialised ones stay assignments, bare ones vanish", async () => {
  const out = flat(await hoist("function f(){ var a = 1, b, c = 2; return a + c }"))
  assert.match(out, /var a, b, c;/)
  assert.match(out, /a = 1, c = 2;/)
  assert.doesNotMatch(out, /var a = 1/)
})

test("a declaration with no initialiser leaves an empty statement", async () => {
  const out = flat(await hoist("function f(){ var a; a = 1 }"))
  assert.match(out, /var a; ; a = 1/)
})

test("a var inside an if-block belongs to the function", async () => {
  const out = flat(await hoist("function f(c){ if (c) { var x = 1 } return x }"))
  assert.match(out, /^function f\(c\)\{ var x; if \(c\) \{ x = 1;? \} return x/)
})

test("a nested function's vars stay in the nested function", async () => {
  const out = await hoist("function outer(){ var a = 1; function inner(){ var b = 2; return b } return a }")
  const o = flat(out)
  assert.match(o, /^function outer\(\)\{ var a; a = 1; function inner\(\)\{ var b; b = 2; return b \}/)
  assert.equal((o.match(/var /g) || []).length, 2)
})

test("top-level vars are hoisted to the top of the program", async () => {
  const out = flat(await hoist('"use strict"; use(x); var x = 1;'))
  assert.match(out, /^"use strict"; var x; use\(x\); x = 1;/)
})

test("let and const are untouched", async () => {
  const out = flat(await hoist("function f(){ let a = 1; const b = 2; return a + b }"))
  assert.equal(out, "function f(){ let a = 1; const b = 2; return a + b }")
})

test("the result still parses and behaves the same", async () => {
  const src = "var r = []; for (var i = 0, n = 3; i < n; i++) { var sq = i * i; r.push(sq) } r.push(typeof late); var late = 1; module.exports = r"
  const run = (code) => { const m = { exports: null }; new Function("module", code)(m); return m.exports }
  assert.deepEqual(run(await hoist(src)), run(src))
})
