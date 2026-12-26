// A speaker on this machine for service.qml: port 80 (the plugin's), on 127.0.0.2.
const http = require("node:http")
let eq = { trebleAmount: 0.5, deskMode: true, deskModeSetting: -3, bassExtension: "standard", balance: 0, odd: "kept" }
let last = ""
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
    if (url.pathname === "/api/event/modifyQueue") return send(200, '"{q}"')
    if (url.pathname === "/api/event/pollQueue") return setTimeout(() => send(200, []), 3000)
    if (url.pathname === "/api/setData") {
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
