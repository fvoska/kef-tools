// A speaker for tests, behind the http port, on the test's scheduler: the
// event queue connects and never has news, and the EQ block is read and
// written as on the real one: taken at once, in force applyMs later.
const Rx = require("rxjs")

const ok = (json) => ({ ok: true, status: 200, json: json, text: JSON.stringify(json), dateMs: 0 })
const fail = (status, text) => ({ ok: false, status: status, json: null, text: text || "" })

// The fields and values are what an LSX II LT with firmware 2.2.91 gave on
// 2026-12-26 (its profileId left out), but for the subwoofer and crossover
// (it had one, at 80/80). `later` stands for a field nobody knows yet.
const plainEq = () => ({
  subOutLPFreq: 55, audioPolarity: "normal", wallMode: false, subwooferCount: 0, subwooferGain: 0, wallMounted: false,
  highPassMode: true, isEqMode: false, wallModeSetting: -3, trebleAmount: 0, balance: 0, highPassModeFreq: 65,
  subwooferPolarity: "normal", phaseCorrection: true, isExpertMode: true, wirelessSub: "none", profileName: "Expert",
  dialogueMode: false, deskMode: false, profileId: "00000000-0000-0000-0000-000000000000", subEnableStereo: false,
  subwooferOut: true, subwooferPreset: "custom", soundProfile: "default", deskModeSetting: -3, isKW1: false,
  bassExtension: "standard", later: 1
})
// Its ranges, as /api/getRows gives them.
const plainRows = () => Object.entries({
  balance: [-30, 30, 1], deskModeSetting: [-10, 0, 0.5], wallModeSetting: [-10, 0, 0.5], trebleAmount: [-3, 3, 0.25],
  highPassModeFreq: [50, 120, 2.5], subOutLPFreq: [40, 250, 2.5], subwooferGain: [-10, 10, 1], subwooferCount: [0, 2, 1]
}).map(([name, r]) => ({ name: name, descriptor: { range: { min: r[0], max: r[1], step: r[2] } } }))

// options: eq (fields), limits ({ field: [from, to] }: a value beyond is taken
// as the nearest allowed), applyMs, replyMs, source, status, version (2 | 1 | 0: no EQ), refuse (HTTP status for EQ writes),
// inputs: { usb: fields, tv: fields } the profile of each input, kept as go-kef-w2 describes it: loaded when the input
// is selected, and when it is left the EQ is saved in it and in all with the same profileId,
// losesMany: of more than four fields changed at once it takes four, and has the others for a moment only, as an LSX II LT does,
// stuckInputs: takes an input's profile and does nothing with it, stuckVolume: takes a volume and does nothing with it, signed: "eq" | "all": plain changes of the EQ, or all of them, are refused with 401; signedAnswer: what
// kef-now-send answers in place of doing it
function fakeSpeaker(scheduler, options) {
  const s = Object.assign({ applyMs: 70, replyMs: 10, source: "usb", status: "powerOn", version: 2, refuse: 0, down: false, volume: 30, signed: "" }, options)
  s.eq = Object.assign(plainEq(), options && options.eq)
  if (s.inputs) for (const k in s.inputs) s.inputs[k] = Object.assign(plainEq(), s.inputs[k])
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
    case "player:volume": return { type: "i32_", i32_: s.volume }
    case "settings:/kef/host/maximumVolume": return { type: "i32_", i32_: 100 }
    }
    return null
  }
  const events = new Rx.Subject()
  s.push = (path, v) => events.next([{ itemType: "update", path: path, itemValue: v }])
  s.signedBodies = []   // what came signed, by way of kef-now-send
  const reply = (req, signed) => {
    const url = new URL(req.url)
    if (s.down) return fail(0)
    if (req.method === "POST" && !signed && (s.signed === "all" || (s.signed === "eq" && /"(kef:eqProfile|settings:\/kef\/dedicatedEqProfiles)/.test(req.body))))
      return fail(401, '{"error":{"message":"Forbidden","title":"Error","name":"error"}}')
    if (url.pathname === "/api/event/modifyQueue") return ok("{q}")
    if (url.pathname === "/api/getRows") {
      const path = url.searchParams.get("path")
      if (path === "settings:/kef/dedicatedEqProfiles" && s.inputs) {
        const rows = Object.keys(s.inputs).map((k) => ({ path: path + "/" + k, title: k, value: { type: "kefEqProfileV2", kefEqProfileV2: s.inputs[k] } }))
        return ok({ rowsCount: rows.length, rows })
      }
      return path === "kef:dsp/editValue" && s.rows ? ok({ rows: s.rows }) : fail(500, "invalidPath")
    }
    if (url.pathname === "/api/getData") {
      const v = value(url.searchParams.get("path"))
      return v ? ok([v]) : fail(500, "invalidPath")
    }
    s.bodies.push(req.body)
    const body = JSON.parse(req.body)
    const input = /^settings:\/kef\/dedicatedEqProfiles\/(\w+)$/.exec(body.path)
    if (input) {
      if (!s.inputs || !s.inputs[input[1]]) return fail(500, "invalidPath")
      s.inputWrites = (s.inputWrites || []).concat([input[1]])
      if (!s.stuckInputs) s.inputs[input[1]] = body.value.kefEqProfileV2
    }
    if (/^kef:eqProfile/.test(body.path)) {
      if (s.refuse) return fail(s.refuse, "no")
      const block = body.value[type()]
      s.eqWrites.push(block)
      const next = Object.assign({}, s.version === 1 ? block.dspInfo : block)
      for (const k in s.limits || {}) next[k] = Math.min(Math.max(next[k], s.limits[k][0]), s.limits[k][1])
      const old = s.eq
      scheduler.schedule(() => { s.eq = next }, s.applyMs)
      const changed = Object.keys(next).filter((k) => next[k] !== old[k])
      if (s.losesMany && changed.length > 4) scheduler.schedule(() => {
        s.eq = Object.assign({}, next); changed.slice(4).forEach((k) => { s.eq[k] = old[k] })
      }, s.applyMs + 120)
    }
    if (body.path === "player:volume") {
      if (!s.stuckVolume) s.volume = body.value.i32_
      s.volumes = (s.volumes || []).concat([s.volume])
      scheduler.schedule(() => s.push("player:volume", value("player:volume")), 20)
    }
    if (body.path === "settings:/kef/play/physicalSource") {
      if (s.inputs) {
        for (const k in s.inputs) if (k === s.source || s.inputs[k].profileId === s.eq.profileId) s.inputs[k] = s.eq
        s.eq = Object.assign({}, s.inputs[body.value.kefPhysicalSource] || s.eq)
      }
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
  // bin/kef-now-send: { stdin } → { code, stdout }.
  s.send = (opts) => Rx.timer(200, scheduler).pipe(Rx.map(() => {
    const ask = JSON.parse(opts.stdin)
    s.signedBodies.push(ask)
    const r = s.signedAnswer || reply({ method: "POST", url: "https://" + ask.host + ":4430" + ask.target, body: ask.body }, true)
    return { code: 0, stdout: JSON.stringify({ ok: r.ok, status: r.status, text: r.text, registered: !!ask.register && r.status > 0 }) + "\n" }
  }))
  return s
}

module.exports = { fakeSpeaker, plainEq, plainRows }
