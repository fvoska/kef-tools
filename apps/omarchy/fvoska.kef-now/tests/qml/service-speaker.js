// A speaker on this machine for service.qml: port 80 (the plugin's), on 127.0.0.2.
const http = require("node:http")
let eq = { trebleAmount: 0.5, deskMode: true, deskModeSetting: -3, bassExtension: "standard", balance: 0, odd: "kept" }
let last = ""
// kef-now's commands on their way to the service: a stand-in for the shell's IPC.
const calls = []
let serviceWaits = null
let callId = 0
const answers = new Map()
const next = () => { if (serviceWaits && calls.length > 0) { const f = serviceWaits; serviceWaits = null; f(calls.shift()) } }
const values = {
  "settings:/kef/play/physicalSource": { type: "kefPhysicalSource", kefPhysicalSource: "usb" },
  "settings:/kef/host/speakerStatus": { type: "kefSpeakerStatus", kefSpeakerStatus: "powerOn" },
  "settings:/deviceName": { type: "string_", string_: "KEF LSX II LT" }, "player:volume": { type: "i32_", i32_: 30 }
}
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x")
  const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(typeof body === "string" ? body : JSON.stringify(body)) }
  let text = ""
  req.on("data", (d) => { text += d })
  req.on("end", () => {
    if (url.pathname === "/last-write") return send(200, last)
    if (url.pathname === "/call") { const id = ++callId; answers.set(id, (body) => send(200, body)); calls.push({ id, args: JSON.parse(text) }); return next() }
    if (url.pathname === "/next-call") { serviceWaits = (c) => send(200, c); return next() }
    if (url.pathname === "/answer") { const { id, text: body } = JSON.parse(text); answers.get(id)(body); answers.delete(id); return send(200, "{}") }
    if (url.pathname === "/api/event/modifyQueue") return send(200, '"{q}"')
    if (url.pathname === "/api/event/pollQueue") return setTimeout(() => send(200, []), 3000)
    // As firmware 2.2.91: a change of the EQ is taken only signed, which the
    // test's stand-in for bin/kef-now-send says with /signed.
    if (url.pathname === "/api/setData") return send(401, { error: { message: "Forbidden", title: "Error", name: "error" } })
    if (url.pathname === "/signed") {
      text = JSON.parse(text).body
      last = text
      const value = JSON.parse(text).value
      setTimeout(() => { eq = value.kefEqProfileV2 }, 70)
      return send(200, true)
    }
    const path = url.searchParams.get("path")
    if (path === "kef:eqProfile/v2") return send(200, [{ type: "kefEqProfileV2", kefEqProfileV2: eq }])
    return values[path] ? send(200, [values[path]]) : send(500, { error: "invalidPath" })
  })
}).listen(80, "127.0.0.2", () => console.log("ready"))
