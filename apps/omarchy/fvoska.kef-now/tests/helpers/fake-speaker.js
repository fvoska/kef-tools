// A speaker for tests, behind the http port, on the test's scheduler: the
// event queue connects and never has news, and the EQ block is read and
// written as on the real one: taken at once, in force applyMs later.
const Rx = require("rxjs")

const ok = (json) => ({ ok: true, status: 200, json: json, text: JSON.stringify(json), dateMs: 0 })
const fail = (status, text) => ({ ok: false, status: status, json: null, text: text || "" })

const plainEq = () => ({
  profileName: "", profileId: "", deskMode: false, deskModeSetting: -3, wallMode: false, wallModeSetting: -3,
  trebleAmount: 0, bassExtension: "standard", phaseCorrection: true, balance: 0, highPassMode: true,
  highPassModeFreq: 65, subOutLPFreq: 55, subwooferGain: 0, subwooferPolarity: "normal", subwooferOut: true, subwooferCount: 0,
  subwooferPreset: "custom", later: 1
})

// options: eq (fields), limits ({ field: [from, to] }: a value beyond is taken
// as the nearest allowed), applyMs, replyMs, source, status, version (2 | 1 | 0: no EQ), refuse (HTTP status for EQ writes)
function fakeSpeaker(scheduler, options) {
  const s = Object.assign({ applyMs: 70, replyMs: 10, source: "usb", status: "powerOn", version: 2, refuse: 0, down: false }, options)
  s.eq = Object.assign(plainEq(), options && options.eq)
  s.eqWrites = []     // the EQ blocks written, as sent
  s.bodies = []       // the text of every write
  s.reads = 0
  const type = () => (s.version === 1 ? "kefEqProfile" : "kefEqProfileV2")
  const envelope = () => {
    const out = { type: type() }
    out[type()] = s.version === 1 ? { dspInfo: Object.assign({}, s.eq) } : Object.assign({}, s.eq)
    return out
  }
  const value = (path) => {
    if (path === (s.version === 1 ? "kef:eqProfile" : "kef:eqProfile/v2") && s.version > 0) { s.reads++; return envelope() }
    switch (path) {
    case "settings:/kef/play/physicalSource": return { type: "kefPhysicalSource", kefPhysicalSource: s.source }
    case "settings:/kef/host/speakerStatus": return { type: "kefSpeakerStatus", kefSpeakerStatus: s.status }
    case "settings:/kef/host/modelName": return { type: "string_", string_: "SP4077" }
    case "settings:/deviceName": return { type: "string_", string_: "KEF" }
    case "player:volume": return { type: "i32_", i32_: 30 }
    case "settings:/kef/host/maximumVolume": return { type: "i32_", i32_: 100 }
    }
    return null
  }
  const events = new Rx.Subject()
  s.push = (path, v) => events.next([{ itemType: "update", path: path, itemValue: v }])
  const reply = (req) => {
    const url = new URL(req.url)
    if (s.down) return fail(0)
    if (url.pathname === "/api/event/modifyQueue") return ok("{q}")
    if (url.pathname === "/api/getRows") return s.rows ? ok({ rows: s.rows }) : fail(500, "invalidPath")
    if (url.pathname === "/api/getData") {
      const v = value(url.searchParams.get("path"))
      return v ? ok([v]) : fail(500, "invalidPath")
    }
    s.bodies.push(req.body)
    const body = JSON.parse(req.body)
    if (/^kef:eqProfile/.test(body.path)) {
      if (s.refuse) return fail(s.refuse, "no")
      const block = body.value[type()]
      s.eqWrites.push(block)
      const next = Object.assign({}, s.version === 1 ? block.dspInfo : block)
      for (const k in s.limits || {}) next[k] = Math.min(Math.max(next[k], s.limits[k][0]), s.limits[k][1])
      scheduler.schedule(() => { s.eq = next }, s.applyMs)
    }
    if (body.path === "settings:/kef/play/physicalSource") {
      s.source = body.value.kefPhysicalSource
      s.status = "powerOn"
      scheduler.schedule(() => {
        s.push(body.path, value(body.path))
        s.push("settings:/kef/host/speakerStatus", value("settings:/kef/host/speakerStatus"))
      }, 50)
    }
    return ok(true)
  }
  s.http = (req) => {
    if (req.url.indexOf("/api/event/pollQueue") >= 0) {
      return s.down ? Rx.timer(s.replyMs, scheduler).pipe(Rx.map(() => fail(0)))
        : Rx.merge(events, Rx.timer(10000, scheduler).pipe(Rx.map(() => []))).pipe(Rx.take(1), Rx.map(ok))
    }
    return Rx.timer(s.replyMs, scheduler).pipe(Rx.map(() => reply(req)))
  }
  return s
}

module.exports = { fakeSpeaker, plainEq }
