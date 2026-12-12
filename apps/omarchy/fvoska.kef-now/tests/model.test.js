// node --test tests/   (from the plugin folder)
// Fixtures are the macOS app's, captured from a real LSX II LT (firmware 2.1.86).
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const M = require("../Model.js")

const fixtures = path.resolve(__dirname, "../../../macos/Tests/KefKitTests/Fixtures")
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(fixtures, name), "utf8"))

test("parses AirPlay now playing with cover and duration", () => {
  const np = M.parseNowPlaying(fixture("player-data-airplay.json"))
  assert.equal(np.state, "playing")
  assert.equal(np.title, "Dr. Music")
  assert.equal(np.artist, "Blue Öyster Cult")
  assert.equal(np.album, "Extraterrestrial Live")
  assert.equal(np.durationMs, 219000)
  assert.equal(np.serviceID, "airplay")
  assert.match(np.coverUrl, /^http:\/\/192\.168\.1\.22/)
  assert.equal(np.controls, null)
  assert.deepEqual(M.transport(np), { previous: false, next: false, playPause: true, hint: "" })
  assert.equal(M.playPauseCommand(np), "stop")
})

test("paused AirPlay can only be resumed at the source", () => {
  const np = M.parseNowPlaying(fixture("player-data-airplay.json"))
  np.state = "paused"
  assert.equal(M.transport(np).playPause, false)
  assert.equal(M.transport(np).hint, "transport.airplayPaused")
})

test("Google Cast lists its controls and a service name override", () => {
  const np = M.parseNowPlaying(fixture("player-data-googlecast.json"))
  assert.deepEqual(np.controls, { pause: true, next: true, previous: true })
  assert.equal(np.coverUrl, "") // skin:iconGooglecast is not a web image
  assert.deepEqual(M.headline(np, "wifi", "ethernet"), { key: "", arg: "Casting Roon" })
  assert.equal(M.playPauseCommand(np), "pause")
})

test("USB is a physical input with no transport", () => {
  const np = M.parseNowPlaying(fixture("player-data-usb.json"))
  assert.ok(M.isPhysicalInput(np))
  assert.deepEqual(M.headline(np, "usb", "unknown"), { key: "headline.input", arg: "USB" })
  assert.equal(M.transport(np).playPause, false)
})

test("idle headline", () => {
  assert.deepEqual(M.headline(M.emptyNowPlaying(), "wifi", "wifi"), { key: "headline.nothing", arg: "" })
})

test("tolerates garbage", () => {
  for (const junk of [null, 1, "x", [], [null], { trackRoles: 5 }]) {
    const np = M.parseNowPlaying(junk)
    assert.equal(np.title, "")
  }
  const np = M.parseNowPlaying([{ trackRoles: { title: "<img src=x>", icon: "file:///etc/passwd" } }])
  assert.equal(np.title, "<img src=x>") // shown as plain text by the panel
  assert.equal(np.coverUrl, "")
})

test("network medium from network:info", () => {
  assert.equal(M.networkMedium(fixture("network-info-wired.json")), "ethernet")
  assert.equal(M.networkMedium([{ networkInfo: { wireless: { state: "up" } } }]), "wifi")
  assert.equal(M.networkMedium(null), "unknown")
})

test("sources", () => {
  assert.equal(M.sourceKind("optic"), "optical")
  assert.equal(M.sourceKind("optical"), "optical")
  assert.deepEqual(M.availableSources("usb"), M.selectableSources)
  assert.deepEqual(M.availableSources("coaxial").slice(-1), ["coaxial"])
  assert.deepEqual(M.availableSources("standby"), M.selectableSources)
  assert.equal(M.sourceName("wifi", "ethernet"), "Ethernet")
  assert.equal(M.sourceName("tv"), "HDMI")
  assert.equal(M.ledColor("bluetooth", false, ""), M.ledColors.blue)
  assert.equal(M.ledColor("wifi", false, "spotify"), M.ledColors.green)
  assert.equal(M.ledColor("usb", true, ""), M.ledColors.amber)
})

test("volume step moves only the way it asks", () => {
  assert.equal(M.stepVolume(30, "up", 2, 100), 32)
  assert.equal(M.stepVolume(1, "down", 2, 100), 0)
  assert.equal(M.stepVolume(99, "up", 5, 100), 100)
  // outside the limits already: a down press never goes up
  assert.equal(M.stepVolume(10, "down", 2, 100, 20, 60), 10)
  assert.equal(M.stepVolume(70, "up", 2, 100, 20, 60), 70)
  assert.equal(M.stepVolume(70, "down", 2, 100, 20, 60), 60)
  assert.equal(M.clampStep(50), 10)
  assert.equal(M.clampStep("x"), M.defaultStep)
})

test("echo matching ignores key order", () => {
  assert.ok(M.sameValue({ type: "i32_", i32_: 4 }, { i32_: 4, type: "i32_" }))
  assert.ok(!M.sameValue(M.i32(4), M.i32(5)))
})

test("avahi discovery keeps resolved KEF IPv4 entries", () => {
  const text = [
    '+;enp39s0;IPv4;KEF\\032LSX\\032II\\032LT;AirPlay Remote Video;local',
    '=;enp39s0;IPv6;KEF\\032LSX\\032II\\032LT;AirPlay Remote Video;local;lsx.local;fe80::1;7000;"model=LSX II LT" "manufacturer=KEF"',
    '=;enp39s0;IPv4;KEF\\032LSX\\032II\\032LT;AirPlay Remote Video;local;lsx.local;192.168.1.22;7000;"acl=0" "model=LSX II LT" "manufacturer=KEF"',
    '=;enp39s0;IPv4;Living\\032Room;AirPlay Remote Video;local;tv.local;192.168.1.30;7000;"model=AppleTV" "manufacturer=Apple"',
  ].join("\n")
  assert.deepEqual(M.parseAvahi(text), [{ host: "192.168.1.22", name: "KEF LSX II LT", model: "LSX II LT" }])
})

test("hosts", () => {
  assert.ok(M.isValidHost("192.168.1.22"))
  assert.ok(M.isValidHost("lsxlite-8417150a062b.local"))
  assert.ok(!M.isValidHost("1.2.3.4/x"))
  assert.ok(!M.isValidHost("a b"))
  assert.ok(!M.isValidHost("host:80"))
})

test("time format", () => {
  assert.equal(M.formatTime(219000), "3:39")
  assert.equal(M.formatTime(-5), "0:00")
})

test("cliamp covers a wired input while it plays or is paused", () => {
  const usb = M.parseNowPlaying(fixture("player-data-usb.json"))
  const airplay = M.parseNowPlaying(fixture("player-data-airplay.json"))
  const playing = { present: true, state: "playing", title: "Thank You for Sending Me an Angel" }
  assert.equal(M.resolvePlayback(true, false, "usb", usb, playing), "cliamp")
  assert.equal(M.resolvePlayback(true, false, "usb", usb, { ...playing, state: "paused" }), "cliamp")
  assert.equal(M.resolvePlayback(true, false, "usb", usb, { ...playing, state: "stopped" }), "kef")
  assert.equal(M.resolvePlayback(true, false, "usb", usb, { ...playing, title: "" }), "kef")
  assert.equal(M.resolvePlayback(true, false, "usb", usb, { present: false }), "kef")
  assert.equal(M.resolvePlayback(false, false, "usb", usb, playing), "kef")   // switched off
  assert.equal(M.resolvePlayback(true, true, "usb", usb, playing), "kef")    // standby
  assert.equal(M.resolvePlayback(true, false, "wifi", airplay, playing), "kef") // network stream wins
  // source event can arrive before player data: the input alone decides
  assert.equal(M.resolvePlayback(true, false, "optical", M.emptyNowPlaying(), playing), "cliamp")
})

test("cliamp bus names", () => {
  assert.ok(M.isCliampBusName("org.mpris.MediaPlayer2.cliamp"))
  assert.ok(M.isCliampBusName("org.mpris.MediaPlayer2.cliamp.instance2"))
  assert.ok(!M.isCliampBusName("org.mpris.MediaPlayer2.cliampx"))
  assert.ok(!M.isCliampBusName("org.mpris.MediaPlayer2.spotify"))
})

test("art urls for a local player", () => {
  assert.equal(M.safeArtUrl("file:///tmp/cover.jpg"), "file:///tmp/cover.jpg")
  assert.equal(M.safeArtUrl("https://x/y.png"), "https://x/y.png")
  assert.equal(M.safeArtUrl("javascript:alert(1)"), "")
  assert.equal(M.safeArtUrl(undefined), "")
})

test("cliamp station from status --json", () => {
  const json = JSON.stringify({ ok: true, state: "playing", track: { title: "T", station: "Radio Paradise · Main Mix (FLAC)" } })
  assert.equal(M.cliampStation(json), "Radio Paradise · Main Mix (FLAC)")
  assert.equal(M.cliampStation("cliamp is not running"), "")
  assert.equal(M.cliampStation(JSON.stringify({ track: { title: "local" } })), "")
})

test("media keys go to the speaker only while it is the player", () => {
  const usb = M.parseNowPlaying(fixture("player-data-usb.json"))
  const airplay = M.parseNowPlaying(fixture("player-data-airplay.json"))
  const cast = M.parseNowPlaying(fixture("player-data-googlecast.json"))
  assert.equal(M.mediaKeyOwner(true, false, "wifi", airplay, false), "kef")
  assert.equal(M.mediaKeyOwner(true, false, "wifi", cast, false), "kef")
  // A desktop player feeding USB keeps its keys; cliamp takes them.
  assert.equal(M.mediaKeyOwner(true, false, "usb", usb, false), "")
  assert.equal(M.mediaKeyOwner(true, false, "usb", usb, true), "cliamp")
  assert.equal(M.mediaKeyOwner(true, false, "optical", M.emptyNowPlaying(), false), "")
  // Standby or unreachable: not ours.
  assert.equal(M.mediaKeyOwner(true, true, "wifi", airplay, false), "")
  assert.equal(M.mediaKeyOwner(false, false, "wifi", airplay, false), "")
})

test("Music Assistant: discovery, URL check, player match", () => {
  const line = '=;enp39s0;IPv4;503e;_mass._tcp;local;mass.local;192.168.1.84;8095;"server_id=503e" "base_url=http://192.168.1.84:8095" "name=Music Assistant (d5369777-music-assistant)"'
  assert.deepEqual(M.parseMassAvahi(line + "\n" + line.replace("IPv4", "IPv6")),
    [{ url: "http://192.168.1.84:8095", name: "Music Assistant (d5369777-music-assistant)" }])
  assert.equal(M.isMassUrl("http://192.168.1.84:8095"), true)
  assert.equal(M.isMassUrl("https://mass.local"), true)
  assert.equal(M.isMassUrl("http://192.168.1.84:8095/api"), false)
  assert.equal(M.isMassUrl("http://user:pw@host"), false)
  assert.equal(M.isMassUrl("file:///etc/passwd"), false)

  const kef = (id, type, state, ip = "192.168.1.22") =>
    ({ player_id: id, type, name: id, available: true, playback_state: state, device_info: { identifiers: { ip_address: ip } } })
  const players = [kef("ap1", "protocol", "idle"), kef("merged", "player", "idle"), kef("other", "player", "playing", "192.168.1.30")]
  assert.equal(M.massMatchPlayer(players, "192.168.1.22").id, "merged")
  players[0].playback_state = "playing"
  assert.deepEqual(M.massMatchPlayer(players, "192.168.1.22"), { id: "ap1", name: "ap1", state: "playing" })
  assert.equal(M.massMatchPlayer(players, "192.168.1.99"), null)
  assert.equal(M.massMatchPlayer("nope", "192.168.1.22"), null)
})

test("the sender takes AirPlay transport only while it plays or is paused", () => {
  const airplay = M.parseNowPlaying(fixture("player-data-airplay.json"))
  const cast = M.parseNowPlaying(fixture("player-data-googlecast.json"))
  const usb = M.parseNowPlaying(fixture("player-data-usb.json"))
  assert.equal(M.senderTakesTransport("wifi", airplay, "playing"), true)
  assert.equal(M.senderTakesTransport("wifi", airplay, "paused"), true)
  assert.equal(M.senderTakesTransport("wifi", airplay, "idle"), false)
  // Cast passes the speaker's controls on to the sender itself.
  assert.equal(M.senderTakesTransport("wifi", cast, "playing"), false)
  assert.equal(M.senderTakesTransport("usb", usb, "playing"), false)
})

test("a Home Assistant token pasted for Music Assistant is recognised", () => {
  const jwt = (claims) => "e30." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".sig"
  assert.equal(M.isHomeAssistantToken(jwt({ iss: "c19a", iat: 1, exp: 2 })), true)
  assert.equal(M.isHomeAssistantToken(jwt({ sub: "u", jti: "t", username: "me", role: "admin", iss: "music-assistant", iat: 1, exp: 2 })), false)
  assert.equal(M.isHomeAssistantToken("not-a-jwt"), false)
  assert.equal(M.isHomeAssistantToken("a.!!!.c"), false)
})

test("Music Assistant: player list for Settings, and a picked player", () => {
  const pl = (id, name, extra = {}) => ({ player_id: id, type: "player", name, available: true, playback_state: "idle",
    device_info: { identifiers: { ip_address: extra.ip || "192.168.1.50" } }, ...extra })
  const players = [
    pl("roam", "Roam"),
    pl("kef", "KEF LSX II LT", { ip: "192.168.1.22" }),
    pl("ap_kef", "KEF (AirPlay)", { ip: "192.168.1.22", type: "protocol" }),
    pl("move", "Move", { hide_in_ui: true }),
    pl("denon", "Denon", { available: false }),
  ]
  assert.deepEqual(M.massPlayerOptions(players, "192.168.1.22").map(o => [o.id, o.matches]), [["kef", true], ["roam", false]])
  assert.equal(M.massPickPlayer(players, "192.168.1.22", "").id, "kef")       // automatic
  assert.equal(M.massPickPlayer(players, "192.168.1.22", "roam").id, "roam")  // picked
  assert.equal(M.massPickPlayer(players, "192.168.1.22", "gone"), null)
  assert.equal(M.massPickPlayer(players, "192.168.1.22", "denon"), null)      // unavailable
})

test("Roon: zone state, automatic zone by the speaker's name, picked zone", () => {
  const z = (id, name, state) => ({ id, name, state })
  const zones = [z("1", "Bedroom", "playing"), z("2", "KEF LSX II LT", "paused"), z("3", "kef lsx ii lt", "loading")]
  assert.equal(M.roonZoneState(z("x", "x", "loading")), "playing")
  assert.equal(M.roonZoneState(z("x", "x", "stopped")), "idle")
  assert.equal(M.roonPickZone(zones, "KEF LSX II LT", "").id, "3")   // name match, playing wins
  assert.equal(M.roonPickZone(zones, "KEF LSX II LT", "1").id, "1")  // picked
  assert.equal(M.roonPickZone(zones, "KEF LSX II LT", "gone"), null)
  assert.equal(M.roonPickZone(zones, "", ""), null)
  assert.equal(M.roonControl("play_pause"), "playpause")
  assert.equal(M.roonControl("seek"), "")
  assert.equal(M.isRoonAddress("192.168.1.41"), true)
  assert.equal(M.isRoonAddress("core.local:9331"), true)
  assert.equal(M.isRoonAddress("core.local:99999"), false)
  assert.equal(M.isRoonAddress("a b"), false)
})
