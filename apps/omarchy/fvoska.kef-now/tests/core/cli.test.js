// The command line, against the simulated speaker and room: each command as
// bin/kef-now-cli sends it, until its answer is there.
const test = require("node:test")
const assert = require("node:assert/strict")
const cli = require("../../core/cli.js")
const { E } = require("../../core/events.js")
const { setup, MINUTE } = require("../helpers/calibration.js")
const { tr } = require("../helpers/strings.js")

// As kef-now-cli settle(): asks until it no longer waits, then what follows.
function terminal(options) {
  const t = setup(Object.assign({ window: false }, options))
  const once = (argv) => { const r = cli.run(t.state(), argv); r.events.forEach(t.store.dispatch); return Object.assign(r, { text: r.lines.map(tr).join("\n") }) }
  const type = (line, limit) => {
    let argv = Array.isArray(line) ? line : line.split(" ")
    const end = t.scheduler.now() + (limit || 20000)
    for (;;) {
      const r = once(argv)
      if (r.wait) { if (t.scheduler.now() > end) return Object.assign(r, { late: true }); t.wait(200); continue }
      if (!r.ok || !r.then) return r
      argv = r.then
    }
  }
  return Object.assign(t, { type, once })
}
const measured = (options) => { const t = terminal(options); assert.equal(t.type("calibrate", 15 * MINUTE).ok, true); return t }

test("eq: shows every setting, with the window closed", () => {
  const t = terminal({ speaker: { eq: { trebleAmount: -1.5, deskMode: true, deskModeSetting: -4, subwooferCount: 1 } } })
  assert.equal(t.state().eq.open, false)
  const r = t.type("eq")
  assert.match(r.text, /^desk +−4\.0 dB$/m)
  assert.match(r.text, /^wall +off$/m)
  assert.match(r.text, /^treble +−1\.5 dB$/m)
  assert.match(r.text, /^sub-below +55 Hz$/m)
  assert.equal(r.data.desk, -4)
  assert.equal(r.data.bass, "standard")
  // It does not go on asking the speaker for ever.
  t.wait(60000)
  const reads = t.speaker.reads
  t.wait(60000)
  assert.equal(t.speaker.reads, reads)
})

test("eq NAME VALUE: changes the speaker, several at once, and answers when it is done", () => {
  const t = terminal({ speaker: { eq: { subwooferCount: 1 } } })
  const r = t.type("eq treble 1.5 desk -4 bass extra sub-polarity inverted speakers-above 95")
  assert.equal(r.ok, true)
  const e = t.speaker.eq
  assert.deepEqual([e.trebleAmount, e.deskMode, e.deskModeSetting, e.bassExtension, e.subwooferPolarity, e.highPassMode, e.highPassModeFreq],
    [1.5, true, -4, "extra", "inverted", true, 95])
  assert.match(r.text, /^treble +\+1\.5 dB$/m)
  assert.equal(t.type("eq desk off").ok, true)
  assert.equal(t.speaker.eq.deskMode, false)
  assert.equal(t.speaker.eq.deskModeSetting, -4)
  assert.equal(t.type("eq undo").ok, true)
  assert.deepEqual([t.speaker.eq.trebleAmount, t.speaker.eq.bassExtension], [0, "standard"])
  assert.equal(t.type("eq undo").text, "Nothing to undo.")
})

test("a KEF sub preset brings its crossover and level, and a level after it counts", () => {
  const t = terminal({ speaker: { eq: { subwooferCount: 1 } } })
  t.type("eq sub-preset kc62")
  assert.deepEqual([t.speaker.eq.subOutLPFreq, t.speaker.eq.highPassModeFreq, t.speaker.eq.subwooferGain], [47.5, 67.5, -1])
  t.type("eq sub-preset kf92 sub 2")
  assert.deepEqual([t.speaker.eq.subOutLPFreq, t.speaker.eq.subwooferGain, t.speaker.eq.subwooferPreset], [55, 2, "custom"])
})

test("what cannot be is said, and nothing is sent", () => {
  const t = terminal()
  t.type("eq")
  for (const [line, text] of [["eq treble 9", "treble goes from -3 to 3 dB"], ["eq desk 2", "desk goes from -10 to 0 dB, off"], ["eq bass loud", "bass takes one of: less, standard, extra"],
    ["eq phase", "phase takes one of: on, off"], ["eq loudness 3", /^loudness is not an EQ setting/], ["eq treble", /^treble goes from/],
    ["dance", "There is no command dance. See: kef-now help"], ["constructor", /no command/], ["calibrate stop", "No calibration is on."], ["room", /^Nothing is measured/], ["sweeps", /^Nothing/],
    ["profile apply Gone", /no profile Gone/], ["profile save", "A name is missing."], ["target what", /^target takes/], ["volume 400", /^volume goes from 0 to 100/], ["input moon", /^input takes one of: wifi/]]) {
    const r = t.type(line)
    assert.equal(r.ok, false, line)
    if (typeof text === "string") assert.equal(r.text.trim(), text)
    else assert.match(r.text, text)
  }
  assert.equal(t.speaker.eqWrites.length, 0)
})

test("a change the speaker refuses is an error", () => {
  const t = terminal({ speaker: { refuse: 401 } })
  const r = t.type("eq treble 1")
  assert.deepEqual([r.ok, r.text], [false, "The speaker did not take the change: HTTP 401 no"])
})

test("no speaker, or one that does not answer", () => {
  assert.equal(terminal({ settings: { host: "" } }).type("eq").text, "No speaker set")
  const t = terminal({ speaker: { down: true } })
  assert.equal(t.type("eq").ok, false)
  assert.equal(t.type("calibrate").text, "The speaker is not connected.")
})

test("calibrate: runs without the window, tells how far it is, and ends with the result", () => {
  const t = terminal({ speaker: { eq: { deskMode: true, deskModeSetting: -8 } } })
  assert.deepEqual(t.once(["calibrate"]).then, ["progress"])
  t.wait(3000)
  assert.match(t.once(["progress"]).text, /^Checking the level/)
  assert.equal(t.once(["eq", "treble", "1"]).ok, false)
  t.wait(90000)
  const p = t.once(["progress"])
  assert.match(p.text, /^Measuring · .+ · Both speakers together|Left speaker|Right speaker/)
  assert.match(p.text, /\d+% · About/)
  assert.ok(p.data.fraction > 0)
  const r = t.type("progress", 15 * MINUTE)
  assert.equal(r.ok, true)
  assert.match(r.text, /^Distance to the target \(Harman\): Before \d\.\d dB, Measured \d\.\d dB\nCalibrated: from/)
  assert.ok(r.data.now < r.data.before)
  assert.equal(t.state().eq.open, false)
  assert.equal(t.state().profiles.list.length, 1)
})

test("calibrate now and calibrate stop", () => {
  const t = terminal({ speaker: { eq: { trebleAmount: 1.25 } }, assumptions: { leaveSeconds: 600 } })
  t.once(["calibrate"])
  t.wait(60000)
  assert.match(t.once(["progress"]).text, /^Leave the room \d+/)
  assert.equal(t.once(["calibrate", "now"]).ok, true)
  t.wait(15000)
  assert.equal(t.tune().run.phase, "sweep")
  const r = t.type("calibrate stop")
  assert.deepEqual([r.ok, r.text], [true, "Stopped. Your EQ is as it was."])
  assert.equal(t.speaker.eq.trebleAmount, 1.25)
})

test("a calibration that cannot run ends with the reason", () => {
  const t = terminal({ devices: { sources: [] } })
  const r = t.type("calibrate", MINUTE)
  assert.deepEqual([r.ok, r.text], [false, "No measuring mic found. Connect it, or pick it above."])
})

test("measure, room, effects, sweeps, curves, old-eq after a calibration", () => {
  const t = measured({ speaker: { eq: { trebleAmount: 2, subwooferCount: 1 } }, room: { seed: 2, sub: { knob: 0, ms: 4 } } })
  const room = t.type("room")
  assert.match(room.text, /Subwoofer: speakers above/)
  const list = t.type("sweeps")
  assert.match(list.text, /← Best/)
  assert.match(list.text, /Sub crossover .+\(sub level/)
  assert.deepEqual(list.data.map((x) => x.distance), list.data.map((x) => x.distance).sort((a, b) => a - b))
  const one = t.type("sweeps " + list.data[2].id)
  assert.equal(one.data.length, 1)
  assert.equal(t.tune().selected, list.data[2].id)
  const effects = t.type("effects")
  assert.match(effects.text, /Desk mode: For speakers on a desk/)
  assert.match(effects.text, /−5\.0 dB: −\d/)
  assert.ok(effects.data.every((x) => x.measured))
  assert.equal(t.type("curves").text.split("\n").filter((l) => l[0] !== "#").length, 241)
  assert.equal(t.type("measure", 3 * MINUTE).ok, true)
  assert.equal(t.type("old-eq").ok, true)
  assert.equal(t.speaker.eq.trebleAmount, 2)
})

test("sweeps: deleted one by one or all, exported and imported", () => {
  const disk = {}
  let forgotten = 0
  const file = (argv, opts) => {
    const [what, , path] = argv.slice(3)
    if (what === "write") { disk[path] = opts.stdin; return { ok: true, path } }
    if (what === "read") return path in disk ? { ok: true, file: JSON.parse(disk[path]) } : { ok: false, error: "file", text: "no such file" }
    if (what === "forget") { forgotten++; return { ok: true, deleted: 3 } }
    return { ok: false, error: "helper", text: "" }
  }
  const t = measured({ file, speaker: { eq: { trebleAmount: 2 } } })
  const s = () => t.tune().session
  const whole = s()
  assert.match(t.type("sweeps export /x/room.json").text, /^Exported to \/x\/room\.json/)

  // One of a single setting: gone from the list and from the prediction.
  const id = whole.results.findIndex((r) => r.kind === "axis" && r.axis === "treble")
  const level = whole.results[id].level
  assert.ok(whole.positions[0].effects.treble.some((e) => e.level === level))
  assert.equal(t.type("sweeps delete " + id).ok, true)
  assert.equal(s().results.length, whole.results.length - 1)
  assert.ok(!(s().positions[0].effects.treble || []).some((e) => e.level === level))
  assert.deepEqual(s().results[s().best], whole.results[whole.best], "the best is still the best")
  assert.equal(t.type("room").ok, true)
  assert.equal(t.type("effects").ok, true)
  // The best one: the next is the best then.
  assert.equal(t.type("sweeps delete " + s().best).ok, true)
  assert.ok(s().best >= 0 && s().results[s().best])
  // The one the others are compared with, neutral, and nonsense: not alone.
  for (const x of ["0", String(s().results.findIndex((r) => r.kind === "neutral")), "99", "-1", "x", ""]) assert.equal(t.type(["sweeps", "delete", x]).ok, false, x)

  assert.equal(t.type("sweeps delete all").ok, true)
  t.wait(1000)
  assert.deepEqual([s(), forgotten], [null, 1])
  assert.equal(t.type("sweeps").ok, false)
  assert.equal(t.type("sweeps export /x/no.json").ok, false)

  assert.match(t.type("sweeps import /x/room.json").text, /^Imported from/)
  assert.deepEqual(s(), whole)
  // What cannot be used leaves what there is.
  Object.assign(disk, { "/x/other.json": "{}", "/x/half.json": JSON.stringify({ session: Object.assign({}, whole, { positions: [] }) }), "/x/list.json": "[1]" })
  for (const f of ["other", "half", "list", "missing"]) assert.equal(t.type("sweeps import /x/" + f + ".json").ok, false, f)
  assert.deepEqual(s(), whole)
  // The one that is replaced is kept next to it.
  assert.ok(t.ports.callsTo("run").some((c) => c.args[0][0] === "cp" && /calibration\.before-import\.json$/.test(c.args[0][3])))
})

test("effects before any measurement: what is typical", () => {
  const r = terminal().type("effects")
  assert.match(r.text, /Typical, not measured here yet/)
})

test("profiles: save, list, apply, rename, delete, by name in any case", () => {
  const t = terminal({ speaker: { eq: { trebleAmount: 1 } } })
  assert.equal(t.type(["profile", "save", "Late evening"]).text, "Saved as Late evening.")
  t.type("eq treble -3")
  assert.equal(t.type(["profile", "apply", "late EVENING"]).ok, true)
  assert.equal(t.speaker.eq.trebleAmount, 1)
  assert.equal(t.type(["profile", "rename", "Late evening", "Night"]).ok, true)
  assert.match(t.type("profile").text, /^Night {2}Not measured$/)
  assert.equal(t.type("profile delete Night").ok, true)
  assert.deepEqual(t.type("profile list").data, [])
})

test("the speaker's own profiles: listed, applied, copied", () => {
  const t = terminal({ settings: { sameEq: false }, speaker: { eq: { profileId: "e1", profileName: "Expert" }, inputs: { usb: { profileId: "e1", profileName: "Expert" },
    tv: { profileId: "c1", profileName: "Late Cinema", trebleAmount: -2 } } } })
  assert.equal(t.type("profile").text, "On the speaker:\n* Expert  Used by USB\n  Late Cinema  Used by HDMI\n\nOnly on this PC:\n  No profiles yet. Calibration saves one by itself.")
  assert.equal(t.type(["profile", "apply", "late cinema"]).ok, true)
  assert.deepEqual([t.speaker.eq.profileId, t.speaker.eq.trebleAmount], ["c1", -2])
  assert.equal(t.type("eq undo").ok, true)
  assert.deepEqual([t.speaker.eq.profileId, t.speaker.eq.trebleAmount], ["e1", 0])
  assert.equal(t.type(["profile", "copy", "Late Cinema"]).text, "Saved as Late Cinema.")
  assert.equal(t.state().profiles.list[0].values.trebleAmount, -2)
  assert.match(t.type("profile").text, /Only on this PC:\n {2}Late Cinema {2}Not measured$/)
  assert.equal(t.type("profile").data.filter((p) => p.onSpeaker).length, 2)
  assert.equal(t.type("profile copy Nothing").ok, false)
  // Ours by that name comes first: the values only, in the profile that is on.
  assert.equal(t.type(["profile", "apply", "Late Cinema"]).ok, true)
  assert.deepEqual([t.speaker.eq.profileId, t.speaker.eq.trebleAmount], ["e1", -2])
  // The speaker's is the active one; ours says that it has the same settings.
  assert.match(t.type("profile").text, /\n\* Expert[^]*\n {2}Late Cinema {2}Not measured · Same settings as the active one$/)
})

test("KEF Connect's profiles are remembered when they were on, and can be chosen again, whole", () => {
  const block = (id, name, treble) => ({ profileId: id, profileName: name, trebleAmount: treble, dialogueMode: id === "n1" })
  const t = terminal({ window: true, speaker: { eq: block("e1", "Expert", 0), inputs: { usb: block("e1", "Expert", 0), tv: block("e1", "Expert", 0) } } })
  t.wait(5000)
  const theirs = () => t.state().profiles.kefConnect.map((p) => [p.name, p.values.trebleAmount])
  assert.deepEqual(theirs(), [["Expert", 0]])
  // KEF Connect turns another on, then changes it.
  t.speaker.eq = Object.assign({}, t.speaker.eq, block("n1", "Night", -2))
  t.wait(5000)
  t.speaker.eq = Object.assign({}, t.speaker.eq, { trebleAmount: -1 })
  t.wait(5000)
  assert.deepEqual(theirs(), [["Night", -1], ["Expert", 0]])
  t.speaker.eq = Object.assign({}, t.speaker.eq, block("e1", "Expert", 0))
  t.wait(5000)
  assert.equal(t.type("eq-all now").ok, true)
  assert.match(t.type("profile").text, /From KEF Connect, not on the speaker now:\n {2}Night {2}Remembered/)
  assert.equal(t.type("profile apply night").ok, true)
  assert.deepEqual([t.speaker.eq.profileId, t.speaker.eq.profileName, t.speaker.eq.trebleAmount, t.speaker.eq.dialogueMode], ["n1", "Night", -1, true])
  // A change made here is not KEF Connect's: Night can be put back.
  assert.equal(t.type("eq treble 3").ok, true)
  t.wait(5000)
  assert.deepEqual(theirs().find((p) => p[0] === "Night"), ["Night", -1])
  assert.equal(t.type("profile apply Night").ok, true)
  assert.equal(t.speaker.eq.trebleAmount, -1)
  // They are in the file, and come back from it.
  const file = require("../../core/slices/profiles.js")
  const again = file.reduce(file.initial(), { type: E.PROFILES_READ, text: file.toFileText(t.state().profiles) })
  assert.deepEqual(again.kefConnect, t.state().profiles.kefConnect)
  assert.equal(t.type("profile forget Expert").ok, true)
  assert.equal(t.type("profile forget Nothing").ok, false)
})

test("eq-all: the same EQ on all inputs", () => {
  const speaker = () => ({ eq: { profileId: "e1", trebleAmount: 1 }, inputs: { usb: { profileId: "e1", trebleAmount: 1 }, tv: { profileId: "c1", trebleAmount: -2 } } })
  const t = terminal({ speaker: speaker() })
  assert.match(t.type("eq-all").text, /^on\. Still with another EQ: HDMI\./)
  assert.deepEqual(t.type("eq-all").data, { on: true, others: ["tv"] })
  assert.equal(t.type("eq-all now").text, "on. What you set here, a profile or a calibration goes to every input.")
  assert.equal(t.speaker.inputs.tv.trebleAmount, 1)
  assert.equal(t.type("eq-all off").text, "off")
  assert.equal(t.state().settings.sameEq, false)
  assert.equal(t.type("eq-all maybe").ok, false)
  assert.equal(terminal().type("eq-all").ok, false)
  const u = terminal({ speaker: speaker(), settings: { sameEq: false } })
  assert.equal(u.type("eq-all on").ok, true)
  assert.equal(u.speaker.inputs.tv.trebleAmount, 1)
})

test("mic, output, target, calibrate-sub", () => {
  const files = { "/m/a.txt": { ok: true, path: "/cfg/kef-now/mic/a.txt", name: "a.txt", up: true }, "/m/house.txt": { ok: true, name: "house", db: new Array(240).fill(0) } }
  const t = terminal({ file: (argv) => files[argv[argv.length - 1]] || { ok: false, error: "file", text: "not a text file" },
    devices: { sources: [{ name: "cam", label: "Webcam", match: false }, { name: "umik", label: "Umik-1", match: true }], effects: ["EasyEffects"] } })
  assert.match(t.type("mic").text, /^ {2}Webcam {2}\[cam\]\n\* Umik-1/)
  assert.equal(t.type("mic webcam").text, "Webcam")
  assert.equal(t.state().settings.calibration.mic, "cam")
  assert.equal(t.type("mic auto").ok, true)
  assert.equal(t.state().settings.calibration.mic, "")
  assert.equal(t.type("mic nothing").ok, false)
  assert.match(t.type("output").text, /EasyEffects is on/)
  assert.match(t.type("mic file /m/a.txt").text, /^a\.txt {2}This file is for a mic that points at the ceiling/)
  assert.equal(t.type("mic file").text, "/cfg/kef-now/mic/a.txt")
  assert.equal(t.type("mic file /m/cat.png").ok, false)
  assert.equal(t.type("mic file none").ok, true)
  assert.equal(t.state().settings.calibration.file, "")
  assert.equal(t.type("target bk").ok, true)
  assert.equal(t.type("target").text, "Brüel & Kjær")
  assert.equal(t.type("target /m/house.txt").text, "house (your file)")
  assert.equal(t.type("target /m/no.txt").ok, false)
  assert.equal(t.type("calibrate-sub off").ok, true)
  assert.equal(t.type("calibrate-sub").data, false)
  assert.match(t.type("calibrate-volume").text, /^automatic\nStarts at the volume you have.* to 60 at most/)
  assert.equal(t.type("calibrate-volume 35").text, "35")
  assert.equal(t.state().settings.calibration.volume, 35)
  assert.match(t.type("calibrate-volume").text, /^35\nThe speaker plays the sweeps at this volume/)
  assert.equal(t.type("calibrate-volume 300").text, "calibrate-volume goes from 0 to 100 or: auto")
  assert.equal(t.type("calibrate-volume loud").ok, false)
  assert.equal(t.type("calibrate-volume auto").ok, true)
  assert.equal(t.state().settings.calibration.volume, -1)
})

test("volume, input and config follow the same rules as the windows", () => {
  const t = terminal()
  t.type("eq")
  assert.equal(t.type("volume 25").ok, true)
  assert.equal(t.state().speaker.volume, 25)
  assert.equal(t.type("input optical").ok, true)
  t.wait(3000)
  assert.equal(t.speaker.source, "optical")
  assert.equal(t.type("config volumeStep 5").ok, true)
  assert.equal(t.state().settings.volumeStep, 5)
  assert.equal(t.type("config roon.enabled true").ok, true)
  assert.equal(t.state().settings.roon.enabled, true)
  assert.equal(t.type("config musicAssistant.url http://ha.local:8095").ok, true)
  assert.equal(t.state().settings.mass.url, "http://ha.local:8095")
  assert.equal(t.type("config limitMax 60").ok, true)
  assert.equal(t.state().settings.limitMax, 60)
  assert.equal(t.type(["config", "host", "not a host!"]).ok, false)
  assert.equal(t.type("config nothing 1").ok, false)
  assert.equal(t.type("config cliamp maybe").ok, false)
  assert.equal(JSON.parse(t.type("config").text).volumeStep, 5)
})

test("find: the speakers avahi-browse saw", () => {
  const line = (name, ip, more) => '=;eth0;IPv4;' + name + ';_airplay._tcp;local;x.local;' + ip + ';7000;' + more
  const t = terminal({ settings: { host: "" } })
  const r = t.type(["found", line("Desk\\032KEF", "192.168.1.22", '"manufacturer=KEF" "model=SP4077"') + "\n" + line("TV", "192.168.1.9", '"manufacturer=LG"')])
  assert.equal(r.data.length, 1)
  assert.match(r.text, /192\.168\.1\.22/)
  assert.equal(t.type(["found", ""]).ok, false)
})

test("every event a window can send has a command", () => {
  // What a click can do, without what makes no sense in a terminal.
  const inWindow = Object.keys(E).filter((k) => /^UI_(EQ|TUNE|PROFILE)_/.test(k))
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../core/cli.js"), "utf8")
  // The chart as text: printed, not copied.
  const other = ["UI_TUNE_COPY"]
  assert.deepEqual(inWindow.filter((k) => !source.includes("E." + k) && !other.includes(k)), [])
})
