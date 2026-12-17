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
  { const p = M.massMatchPlayer(players, "192.168.1.22"); assert.deepEqual([p.id, p.name, p.state], ["ap1", "ap1", "playing"]) }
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

test("with Roon and Music Assistant both set up, the one playing takes transport", () => {
  // MA plays, Roon's zone sits paused: next must not wake Roon up.
  assert.equal(M.pickSender("paused", "playing", ""), "mass")
  assert.equal(M.pickSender("paused", "playing", "roon"), "mass")
  assert.equal(M.pickSender("playing", "paused", "mass"), "roon")
  // Both paused (or both playing): the one that played last.
  assert.equal(M.pickSender("paused", "paused", "mass"), "mass")
  assert.equal(M.pickSender("paused", "paused", "roon"), "roon")
  assert.equal(M.pickSender("playing", "playing", "mass"), "mass")
  assert.equal(M.pickSender("paused", "paused", ""), "roon")
  // Only one of them has the speaker.
  assert.equal(M.pickSender("paused", "idle", "mass"), "roon")
  assert.equal(M.pickSender("idle", "paused", "roon"), "mass")
  assert.equal(M.pickSender("", "", "roon"), "")
  assert.equal(M.pickSender("idle", "", ""), "")
})

test("the source line names Roon or Music Assistant as the sender, even over AirPlay", () => {
  const airplay = M.parseNowPlaying(fixture("player-data-airplay.json"))
  const cast = M.parseNowPlaying(fixture("player-data-googlecast.json"))
  const np = (state, title) => ({ ...airplay, state, title })
  const s = (state, title = "") => ({ state, title })
  // While the speaker plays: the sender that plays too.
  assert.equal(M.nowPlayingSender("wifi", np("playing", "A"), s("paused"), s("playing"), ""), "mass")
  assert.equal(M.nowPlayingSender("wifi", np("playing", "A"), s("playing"), s("idle"), ""), "roon")
  // Both say they play: the title settles it, else the one held.
  assert.equal(M.nowPlayingSender("wifi", np("playing", "Song"), s("playing", "Other"), s("playing", "song"), "roon"), "mass")
  assert.equal(M.nowPlayingSender("wifi", np("playing", "Song"), s("playing"), s("playing"), "mass"), "mass")
  // The speaker's AirPlay title can lag: a playing sender still counts.
  assert.equal(M.nowPlayingSender("wifi", np("playing", "Take Five"), s("playing", "Theme For Ernie"), s("idle", "Quick Trick"), ""), "roon")
  // Speaker plays but no sender does: AirPlay from something else.
  assert.equal(M.nowPlayingSender("wifi", np("playing", "A"), s("paused"), s("paused"), "roon"), "")
  // Resuming: the speaker plays before MA's next poll says so, with no or
  // placeholder metadata ("cliairplay"): the held sender stays.
  assert.equal(M.nowPlayingSender("wifi", np("playing", ""), s("paused"), s("idle"), "mass"), "mass")
  assert.equal(M.nowPlayingSender("wifi", { ...np("playing", "cliairplay"), artist: "", album: "" }, s("paused"), s("idle"), "mass"), "mass")
  assert.equal(M.nowPlayingSender("wifi", { ...np("playing", "Song"), artist: "Phone", album: "" }, s("paused"), s("idle"), "mass"), "")
  // Paused or stopped: the sender that fed it stays, whatever the others do.
  // (MA reports its AirPlay player idle once paused; Roon's zone may sit paused.)
  assert.equal(M.nowPlayingSender("wifi", np("stopped", ""), s("paused"), s("idle"), "mass"), "mass")
  assert.equal(M.nowPlayingSender("wifi", np("paused", "A"), s("playing"), s("idle"), "mass"), "mass")
  assert.equal(M.nowPlayingSender("wifi", np("stopped", ""), s("paused"), s("idle"), ""), "")
  assert.equal(M.nowPlayingSender("wifi", np("stopped", ""), s("paused"), null, "mass"), "")  // MA gone
  // Not a stream a sender feeds.
  assert.equal(M.nowPlayingSender("usb", np("playing", "A"), s("playing"), s("idle"), ""), "")
  assert.equal(M.nowPlayingSender("wifi", { ...cast, state: "playing" }, s("playing"), s("idle"), ""), "")
  assert.equal(M.nowPlayingSender("wifi", np("playing", "A"), null, null, ""), "")
})

test("the speaker's metadata is a placeholder without artist and album", () => {
  assert.equal(M.placeholderMetadata({ title: "", artist: "", album: "" }), true)
  assert.equal(M.placeholderMetadata({ title: "cliairplay", artist: "", album: "" }), true)
  assert.equal(M.placeholderMetadata({ title: "Summer Rising", artist: "Joey Alexander", album: "" }), false)
  assert.equal(M.placeholderMetadata({ title: "Summer Rising", artist: "", album: "Warna" }), false)
})

test("what the sender played fills the card once the speaker drops the stream", () => {
  const ma = M.massPlayerSummary({ player_id: "kef", name: "KEF", playback_state: "idle",
    current_media: { title: "Summer Rising", artist: "Joey Alexander", album: "Warna", duration: 312,
      image_url: "http://192.168.1.84:8095/imageproxy?path=x" } })
  assert.deepEqual(M.senderTrack("mass", null, ma), { title: "Summer Rising", artist: "Joey Alexander", album: "Warna",
    coverUrl: "http://192.168.1.84:8095/imageproxy?path=x", durationMs: 312000 })
  const zone = { id: "1", name: "KEF", state: "paused", title: "Peter Gunn", artist: "Henry Mancini", album: "Best Of", length: 150 }
  assert.deepEqual(M.senderTrack("roon", zone, ma), { title: "Peter Gunn", artist: "Henry Mancini", album: "Best Of", coverUrl: "", durationMs: 150000 })
  assert.equal(M.senderTrack("mass", zone, null), null)
  assert.equal(M.senderTrack("", zone, ma), null)
  assert.equal(M.senderTrack("mass", null, M.massPlayerSummary({ player_id: "kef", current_media: { image_url: "javascript:x" } })), null)
})

test("seeking through the sender: position, length, and whether it can", () => {
  const ma = (state, extra = {}) => M.massPlayerSummary({ player_id: "kef", playback_state: state,
    elapsed_time: 60.4, elapsed_time_last_updated: 1000, current_media: { title: "Song", duration: 300 }, ...extra })
  const zone = (state, extra = {}) => ({ id: "1", state, title: "Song", length: 200, position: 30, seek: true, ...extra })
  // Position: MA's elapsed time runs on from when it was stamped while playing.
  assert.equal(M.senderPositionMs("mass", null, 0, ma("playing"), 1000 * 1000 + 5000), 65400)
  assert.equal(M.senderPositionMs("mass", null, 0, ma("paused"), 1000 * 1000 + 5000), 60400)
  // Roon's from when its position was last heard.
  assert.equal(M.senderPositionMs("roon", zone("playing"), 7000, null, 9500), 32500)
  assert.equal(M.senderPositionMs("roon", zone("paused"), 7000, null, 9500), 30000)
  assert.equal(M.senderPositionMs("", zone("playing"), 7000, ma("playing"), 9500), -1)
  // After a seek MA restarts the AirPlay stream: the player's elapsed time then
  // counts from the restart, current_media's from the track's start. The latter wins.
  const seeked = M.massPlayerSummary({ player_id: "kef", playback_state: "playing",
    elapsed_time: 1.07, elapsed_time_last_updated: 1000,
    current_media: { title: "Song", duration: 248, elapsed_time: 71, elapsed_time_last_updated: 1000.5 } })
  assert.equal(M.senderPositionMs("mass", null, 0, seeked, 1040500), 111000)
  // MA stamps current_media's position only when a track starts or after a
  // seek, so an old stamp is normal: it runs on from there (here 158 s later).
  const old = M.massPlayerSummary({ player_id: "kef", playback_state: "playing",
    current_media: { title: "Song", duration: 248, elapsed_time: 0, elapsed_time_last_updated: 1000 } })
  assert.equal(M.senderPositionMs("mass", null, 0, M.massClock(old, 1158000, 1158000), 1158000), 158000)
  // MA's clock (from its reply's Date header) 60 s ahead of this one: the stamp is moved back.
  assert.equal(M.massClock(old, 1158000, 1218000).elapsedAt, 940000)
  // A few seconds apart (the header has whole seconds), or no header: left alone.
  assert.equal(M.massClock(old, 1158000, 1160000).elapsedAt, 1000000)
  assert.equal(M.massClock(old, 1158000, NaN).elapsedAt, 1000000)
  assert.equal(M.massClock(null, 1158000, 1158000), null)
  // Can seek: Roon says so per zone; MA while it plays or is paused.
  assert.equal(M.senderCanSeek("roon", zone("playing"), null), true)
  assert.equal(M.senderCanSeek("roon", zone("playing", { seek: false }), null), false)
  assert.equal(M.senderCanSeek("mass", null, ma("paused")), true)
  assert.equal(M.senderCanSeek("mass", null, ma("idle")), false)
  assert.equal(M.senderCanSeek("", zone("playing"), ma("playing")), false)
  // Timing follows the sender when its track is the speaker's, or the speaker only has a placeholder.
  const track = { title: "Song", durationMs: 300000 }
  assert.equal(M.senderTimes({ title: "song", artist: "A" }, track), true)
  assert.equal(M.senderTimes({ title: "cliairplay", artist: "", album: "" }, track), true)
  assert.equal(M.senderTimes({ title: "Other", artist: "A" }, track), false)
  assert.equal(M.senderTimes({ title: "Song", artist: "A" }, { title: "Song", durationMs: 0 }), false)
  assert.equal(M.senderTimes({ title: "Song", artist: "A" }, null), false)
})

test("volume limits from Settings: on, off, and never crossing", () => {
  const L = (min, max) => ({ min, max })
  assert.deepEqual(M.editLimit(L(-1, -1), "min", 10, 100), L(10, -1))
  assert.deepEqual(M.editLimit(L(10, -1), "max", 60, 100), L(10, 60))
  assert.deepEqual(M.editLimit(L(10, 60), "min", -1, 100), L(-1, 60))      // off
  assert.deepEqual(M.editLimit(L(10, 60), "min", 70, 100), L(59, 60))      // stays under the highest
  assert.deepEqual(M.editLimit(L(10, 60), "max", 5, 100), L(10, 11))       // stays over the lowest
  assert.deepEqual(M.editLimit(L(-1, -1), "max", 150, 100), L(-1, 100))    // within the speaker's range
  assert.deepEqual(M.editLimit(L(-1, -1), "min", 100, 100), L(99, -1))     // leaves room for the highest
  assert.deepEqual(M.editLimit(L(-1, -1), "max", 0, 100), L(-1, 1))
})

test("an AirPlay sender's mute: held, unless Roon or Music Assistant can change it", () => {
  const airplay = M.parseNowPlaying(fixture("player-data-airplay.json"))
  const playing = { ...airplay, state: "playing" }
  assert.equal(M.muteHeldBySource(true, playing, ""), true)        // bare AirPlay: unmute at the source
  assert.equal(M.muteHeldBySource(true, playing, "mass"), false)   // MA can unmute
  assert.equal(M.muteHeldBySource(true, playing, "roon"), false)
  assert.equal(M.muteHeldBySource(false, playing, ""), false)
  assert.equal(M.muteHeldBySource(true, { ...airplay, state: "paused" }, ""), false)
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

test("Music Assistant: the active queue carries the paused state", () => {
  assert.deepEqual(M.massQueue({ queue_id: "q1", state: "paused", current_item: { name: "Love For Sale" } }),
    { id: "q1", state: "paused", item: "Love For Sale" })
  assert.equal(M.massQueue(null), null)
  assert.equal(M.massQueue({ state: "paused" }), null)
})
