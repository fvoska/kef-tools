// View texts as strings, as Service.qml's tr() makes them.
const strings = require("../../i18n/en.json")

function tr(x) {
  if (x === null || x === undefined) return ""
  if (Array.isArray(x)) return x.map(tr).join("")
  if (typeof x !== "object") return String(x)
  if (x.text !== undefined) return String(x.text)
  if (strings[x.key] === undefined) throw new Error("no text " + x.key)
  const args = (x.args || []).map(tr)
  const places = new Set(strings[x.key].match(/%\d/g) || []).size
  if (places !== args.length) throw new Error(x.key + " has " + places + " places and got " + args.length)
  return strings[x.key].replace(/%(\d)/g, (_, n) => args[n - 1])
}

module.exports = { tr }
