// The shell's JS engine (V4) can drop `return x = f()` when f() is a call, so
// core/ must not use that shape (plain function or arrow body). Write
// `x = f(); return x` instead.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const acorn = require("acorn")

// Returns "line:col description" for every banned shape in `source`.
function findBanned(source) {
  const ast = acorn.parse(source, { ecmaVersion: "latest", sourceType: "script", locations: true })
  const hits = []
  const isAssign = (n) => n && n.type === "AssignmentExpression"
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return
    if (node.type === "ReturnStatement" && isAssign(node.argument)) {
      hits.push(node.loc.start.line + ": return of an assignment")
    }
    if (node.type === "ArrowFunctionExpression" && node.expression && isAssign(node.body)) {
      hits.push(node.loc.start.line + ": arrow with an assignment as its body")
    }
    for (const key of Object.keys(node)) {
      const v = node[key]
      if (Array.isArray(v)) v.forEach(visit)
      else if (v && typeof v.type === "string") visit(v)
    }
  }
  visit(ast)
  return hits
}

function jsFiles(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? jsFiles(p) : p.endsWith(".js") ? [p] : []
  })
}

test("the checker reports return-assign and arrow-assign", () => {
  assert.deepEqual(findBanned("function f(){ var x; return x = g() }"), ["1: return of an assignment"])
  assert.deepEqual(findBanned("var f = () => x = g()"), ["1: arrow with an assignment as its body"])
  assert.deepEqual(findBanned("function f(){ var x; x = g(); return x }; var h = () => { x = 1 }"), [])
})

test("core/ has no return-assign or arrow-assign", () => {
  const core = path.resolve(__dirname, "../core")
  const bad = jsFiles(core).flatMap((f) =>
    findBanned(fs.readFileSync(f, "utf8")).map((h) => path.relative(core, f) + ":" + h))
  assert.deepEqual(bad, [])
})
