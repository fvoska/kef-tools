// tests/helpers/fake-speaker.js on a real port, for host.sh: 127.0.0.2:80.
// GET /state gives what it has.
const http = require("node:http")
const Rx = require("rxjs")
const { fakeSpeaker, plainRows } = require("../helpers/fake-speaker.js")
const expert = { profileId: "e1", profileName: "Expert", trebleAmount: 0 }
const s = fakeSpeaker(Rx.asyncScheduler, { eq: Object.assign({}, expert), rows: plainRows(), losesMany: true,
  inputs: { usb: expert, tv: { profileId: "c1", profileName: "Cinema", trebleAmount: -2 } } })
http.createServer((req, res) => {
  let body = ""
  req.on("data", (d) => { body += d })
  req.on("end", () => {
    const send = (status, text) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(text) }
    if (req.url === "/state") return send(200, JSON.stringify({ eq: s.eq, inputs: s.inputs, volume: s.volume }))
    const sub = s.http({ method: req.method, url: "http://127.0.0.2" + req.url, body }).subscribe((r) => send(r.status || 500, r.text))
    res.on("close", () => sub.unsubscribe())
  })
}).listen(80, "127.0.0.2", () => console.log("ready"))
