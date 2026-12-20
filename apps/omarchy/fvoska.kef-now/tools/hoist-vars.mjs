// Hoists every `var` to the top of its function (or program) scope.
//
// Why: Qt's QML compiler warns qt.qml.usedbeforedeclared when a function body
// reads a `var` that is declared later in the same scope (RxJS and tslib do that
// all the time). A bare `var a, b;` before the first use silences it, so each
// scope gets one such line and the original declarations become assignments:
//   var x = e, y;      ->  x = e;
//   for (var i = 0;;)  ->  for (i = 0;;)
//   for (var k in o)   ->  for (k in o)
// let, const and class are left alone.
import * as acorn from "acorn"
import MagicString from "magic-string"

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"])

function patternNames(p, out) {
  if (!p) return
  switch (p.type) {
    case "Identifier": out.push(p.name); break
    case "ObjectPattern": p.properties.forEach((q) => patternNames(q.type === "Property" ? q.value : q, out)); break
    case "ArrayPattern": p.elements.forEach((q) => patternNames(q, out)); break
    case "AssignmentPattern": patternNames(p.left, out); break
    case "RestElement": patternNames(p.argument, out); break
    default: throw new Error("hoist-vars: unsupported pattern " + p.type)
  }
}

// Every `var` declaration that belongs to this scope, with where it sits.
function collect(node, found, parent, key) {
  if (!node || typeof node.type !== "string") return
  if (node.type === "VariableDeclaration" && node.kind === "var") found.push({ decl: node, parent, key })
  for (const k of Object.keys(node)) {
    const v = node[k]
    const children = Array.isArray(v) ? v : [v]
    for (const c of children) {
      if (c && typeof c.type === "string" && !FUNCTIONS.has(c.type)) collect(c, found, node, k)
    }
  }
}

export function hoistVars(code) {
  const ast = acorn.parse(code, { ecmaVersion: "latest", sourceType: "script" })
  const ms = new MagicString(code)

  function scope(bodyNode, statements) {
    const found = []
    for (const s of statements) {
      if (FUNCTIONS.has(s.type)) continue
      collect(s, found, bodyNode, "body")
    }
    // nested functions inside expressions are reached by `visit`, not here
    const names = []
    for (const { decl, parent, key } of found) {
      for (const d of decl.declarations) patternNames(d.id, names)
      rewrite(decl, parent, key)
    }
    if (names.length) {
      let at = bodyNode.type === "Program" ? 0 : bodyNode.start + 1
      const first = statements[0]
      if (first && first.type === "ExpressionStatement" && first.directive) at = first.end
      ms.appendLeft(at, "\nvar " + [...new Set(names)].join(", ") + ";\n")
    }
  }

  function rewrite(decl, parent, key) {
    const ds = decl.declarations
    const inFor = (parent.type === "ForStatement" && key === "init")
    const inForIn = (parent.type === "ForInStatement" || parent.type === "ForOfStatement") && key === "left"
    if (inForIn) {
      ms.remove(decl.start, ds[0].start)
      return
    }
    const kept = ds.filter((d) => d.init)
    if (!kept.length) {
      ms.overwrite(decl.start, decl.end, inFor ? "" : ";")
      return
    }
    ms.remove(decl.start, kept[0].start)
    for (let i = 0; i < kept.length; i++) {
      if (kept[i].id.type !== "Identifier") {
        ms.appendLeft(kept[i].start, "(")
        ms.appendRight(kept[i].end, ")")
      }
      if (i + 1 < kept.length) ms.overwrite(kept[i].end, kept[i + 1].start, ", ")
    }
    const last = kept[kept.length - 1]
    const declBodyEnd = ds[ds.length - 1].end
    if (declBodyEnd > last.end) ms.remove(last.end, declBodyEnd)
    if (!inFor && code[decl.end - 1] !== ";") ms.appendLeft(decl.end, ";")
  }

  function visit(node) {
    if (!node || typeof node.type !== "string") return
    if (FUNCTIONS.has(node.type) && node.body.type === "BlockStatement") {
      scope(node.body, node.body.body)
    }
    for (const k of Object.keys(node)) {
      const v = node[k]
      if (Array.isArray(v)) v.forEach(visit)
      else if (v && typeof v.type === "string") visit(v)
    }
  }

  scope(ast, ast.body)
  visit(ast)
  return ms.toString()
}
