# Quirks Log

> Cross-cutting weirdness that doesn't belong to a single endpoint. Append
> to this file as you find things. **Observe first, theorise after** —
> log the raw symptom verbatim before writing the explanation, and label
> any causal claim that hasn't been verified by a clean reproduction.

## Format

```markdown
### YYYY-MM-DD — short title

**Observed:** Exactly what happened. Verbatim where possible.
**Where:** Path / file / command / setup.
**Mental model said:** What we expected and why.
**Possible cause (unverified):** Speculation, clearly labelled.
**Clean repro:** Steps that reproduce it from a known state.
**Status:** open / explained / wontfix.
```

---

## Firmware-specific behaviour

*(LSX II LT runs the 1.6 firmware line. LSX II / LS50 W2 run 2.x. Drop
entries here when something the 2.x docs claim doesn't hold on 1.6 — or
vice versa.)*

### 2026-12-26 — EQ changes refused over plain HTTP

**Observed:** `POST /api/setData` for `kef:eqProfile/v2` answers HTTP 401,
`{"error": {"message": "Forbidden", "title": "Error", "name": "error"}}`. `GET /api/getData` and `/api/getRows` answer as before.
**Where:** `kef-now check --write`, LSX II LT, firmware 2.2.91.
**Mental model said:** On 2.1.86 the volume and the input take plain writes; the EQ had not been tried.
**Cause:** this firmware takes EQ changes only signed, over HTTPS (`docs/api/overview.md`, "Signed changes"). The same change
sent that way was taken on the same day. Not known: which firmware brought it, and whether it is so for every path.
**Clean repro:** `kef-now check --write` with a KEF Now from before `bin/kef-now-send`.
**Status:** explained. KEF Now signs what is refused.

---

## Response shape inconsistencies

*(Drop entries here when the value envelope, array wrapping, or role
behaviour differs from `docs/api/overview.md`.)*

---

## State race conditions

*(Drop entries here when two reads racing produce different answers, or
when a write doesn't propagate before the next read.)*

---

## Things community libs claim that LSX II LT doesn't honour

*(Drop entries here when a community library's documented endpoint
returns 404 or behaves differently against the actual speaker.)*

---

## First-contact failures

*(If `docs/verification.md` smoke tests fail in an interesting way, log
it here so the next person doesn't re-debug it.)*

---

### 2026-09-11 — AirPlay sender owns mute and volume while muted

**Observed:** Once the speaker is muted (from the speaker side, the app,
or the IR remote) while an AirPlay stream is active, `setData` writes to
`settings:/mediaPlayer/mute=false` and to `player:volume` are both
acknowledged (`true`) but the underlying value snaps back within about a
second — mute stays `true`, volume reverts to its pre-write level. The
IR remote's own unmute action snaps back the same way. Unmuting from
inside Roon (the AirPlay sender whose zone showed muted) does release
it; KEF Connect cannot unmute either. Muting from the speaker side does
propagate to the sender. With the AirPlay stream stopped, mute and
volume behave as normal setters again.
**Where:** `player:volume`, `settings:/mediaPlayer/mute`, AirPlay
playback from Roon.
**Mental model said:** `setData` is authoritative on the speaker; a
write that returns `true` should stick.
**Possible cause (unverified):** The AirPlay sender continuously
re-asserts its own mute/volume state to the speaker as part of the
AirPlay protocol, overriding the local write almost immediately.
**Clean repro:** Play something over AirPlay from Roon, mute the
speaker, then `setData settings:/mediaPlayer/mute=false` and re-read
within ~2 s — it reads back `true` again. Stop the AirPlay stream and
repeat — the write now sticks.
**Status:** explained (mechanism unverified, symptom reproduced).
**Workaround (Omarchy plugin, 2026-12-15):** while Roon or Music Assistant is
the AirPlay sender, mute goes to the sender's API instead of the speaker —
Roon `transport:2/mute` (per output of the zone, `how: mute|unmute`), Music
Assistant `players/cmd/volume_mute {player_id, muted}` — so it can unmute.
With any other AirPlay sender (or neither set up) the plugin disables its mute
button and says "Unmute from the AirPlay source."

---

### 2026-09-11 — AirPlay transport is stop-only

**Observed:** `player:player/control` with role `activate` and
`{"control":"pause"}` returns HTTP 500 `"Control is not supported"` on
an AirPlay stream from Roon. `{"control":"stop"}` is accepted (`null`,
200) and `player:player/data.state` becomes `stopped`; the stream ends
and must be resumed from the AirPlay sender, the speaker cannot restart
it. `play`, `playPause`, `togglePlayPause` return HTTP 500 `"Directory is
empty. No playable items found."`. The AirPlay now-playing payload
carries no `controls` key, unlike Google Cast and USB.
**Where:** `player:player/control`, AirPlay source.
**Mental model said:** the same command set (pause/play/next/previous)
would work across all network sources, as it does on Google Cast.
**Possible cause (unverified):** AirPlay's own protocol owns
pause/resume at the sender; the speaker's transport endpoint can only
tear down the AirPlay session (`stop`), not control it in place.
**Clean repro:** Stream via AirPlay from Roon, POST each `control` value
above, and diff the responses against the Google Cast case (all four
commands succeed there).
**Status:** explained (mechanism unverified, symptom reproduced). This
matches KEF Connect, where only pause is offered over AirPlay and resume
happens at the source — see
`docs/api/paths/player-player-control.md`.

---

### 2026-09-11 — Bonjour resolve defaults to IPv6 link-local

**Observed:** An `NWConnection` to the speaker's advertised AirPlay
service endpoint connects over IPv6 link-local (`fe80::...%en0`) unless
IPv4 is explicitly forced. `IPv4Address.debugDescription` can also carry
a `%en0` zone-id suffix in this setup.
**Where:** mDNS/Bonjour resolution of `_airplay._tcp` / `_raop._tcp`
records, macOS `Network` framework.
**Mental model said:** service resolution would prefer IPv4 (the
address format used everywhere else in this repo, e.g. `KEF_IP` in
`.env`).
**Possible cause (unverified):** macOS's Bonjour resolver prefers the
link-local IPv6 address advertised alongside the A record when both are
present and reachable.
**Clean repro:** Browse `_airplay._tcp` on macOS, resolve the discovered
name, and inspect the connection's negotiated endpoint without forcing
an address family.
**Status:** open. Practical effect: code that consumes a resolved
endpoint should either force IPv4 or handle a `%<interface>` suffix
rather than assuming a bare dotted-quad. See `docs/discovery.md`.

---

### 2026-09-11 — own `setData` writes echo back as events

**Observed:** A write made through `setData` by the same client that
holds an event queue subscription for that path shows up as an
`itemType: "update"` event on that queue, carrying the new value —
indistinguishable from a change made elsewhere (IR remote, KEF Connect,
another sender).
**Where:** `/api/event/pollQueue`, any subscribed path (`player:volume`
confirmed).
**Mental model said:** the event queue would report only external
changes; a client wouldn't need to distinguish "I just wrote this" from
"something else changed this".
**Possible cause (unverified):** the speaker's event system is a plain
observer on the underlying value store — it does not know or care which
client issued a write, so every write (including the subscriber's own)
produces the same notification.
**Clean repro:** Subscribe to `player:volume`, `setData` a new value
from the same process, and poll — the event for that write arrives on
the same queue.
**Status:** explained (mechanism unverified, symptom reproduced). A
client that blindly applies every event will re-apply its own write;
KEF Now suppresses this by matching echoed values against a short-lived
record of its own in-flight writes. See `docs/api/events.md`.

---

### 2026-09-11 — non-existent paths listed by community libraries

**Observed:** These paths, documented by community libraries, return
HTTP 500 `CMAbstractWorker::invalidPath` ("Node at path '<p>' does not
exist") on this firmware: `player:source`, `player:mute`,
`settings:/kef/play/physical/source`,
`settings:/kef/play/physical/inputSource`,
`settings:/kef/host/standbyTime`, `settings:/kef/host/disableAppVolume`,
`settings:/kef/host/physicalSource`, `kef:play/physicalSource`,
`kef:physicalSource`, `settings:/mediaPlayer/source`,
`player:player/data/playId`, `settings:/kef/host/lastSource`.
**Where:** `GET /api/getData` against each path above, firmware 2.1.86.
**Mental model said:** paths documented by pykefcontrol, aiokef, kefctl,
and the Home Assistant/HomeSeer threads would exist across the whole
LSX/LS50/LS60 family, just possibly under a different response shape.
**Possible cause (unverified):** these libraries target other
models/firmware lines (older LSX/LS50 Wireless generations, or a
different firmware branch) where the node tree differs; the equivalent
state on this speaker lives at a different path (e.g. active input is
`settings:/kef/play/physicalSource`, not
`settings:/kef/play/physical/source`).
**Clean repro:** `curl` each path above against a firmware-2.1.86 LSX II
LT and observe the `invalidPath` error.
**Status:** explained (which paths fail is confirmed; why the libraries
disagree is unverified). See the `broken` rows in
`docs/api/endpoints.md`.

### 2026-12-20 — Qt V4 drops `return x = f()` in ES modules (.mjs)

**Observed:** In an ES module (`.mjs`) loaded by the Omarchy shell, `return x = f()` returned and stored the old value of `x`: the assignment was dropped. This broke RxJS's `throttleTime` (its trailing value). The same code works in a plain `.js` file and in inline QML.
**Where:** Quickshell 0.3.2, Qt 6.12.1, found 2026-12-20. Verified trigger shapes only: (1) `return x = f()` and (2) an arrow function with the expression body `() => x = f()`, where the right side contains a call and the target is a closure variable or a property.
**Mental model said:** An assignment expression returns its value and stores it, in any module type.
**Possible cause (unverified):** Not known. It is inside V4, and only the trigger shapes above were checked. We did not look at other shapes.
**Clean repro:** Run on 2026-12-20 with Quickshell 0.3.2 / Qt 6.12.1. Put `var x = null; var s = function() { return x = mk(); }; s(); console.log(x === null)` in a module, where `mk()` returns an object (`function mk() { return {} }`). Import the module from a `ShellRoot` QML file and run it with `quickshell -p file.qml`. As `.mjs` it logs `true` (the assignment was dropped). The same code as a plain `.js` import logs `false`. `tests/rx-shell.sh` also checks `throttleTime`'s trailing value in the shell.
**Status:** open (worked around).

What the plugin does about it: the logic ships as a plain IIFE bundle (`esbuild --format=iife`, global `KefCore`), never as `.mjs`. `tests/lint.test.js` bans the two trigger shapes in `core/`; write `x = f(); return x` instead.

Two more facts about the same shell JS engine, found in the same spike:

- It has no `setTimeout`, `setInterval` or `globalThis`. RxJS needs timers, so the bundle has a timer shim (`core/timers.js`, injected by esbuild) that sends all timers to a host that `Service.qml` installs with `KefCore.installTimers`. Core code takes a `scheduler` argument and never calls timers directly.
- The IIFE bundle printed seven `qt.qml.usedbeforedeclared` warnings. Each names a variable that is used before its `var` declaration later in the file. A `var` declaration of the name before its first use silences the warning (verified), so `tools/bundle.mjs` (with `tools/hoist-vars.mjs`) hoists the `var` declarations and moves the export block to the end of the IIFE. `make omarchy-test-shell` fails if any such warning comes back. Why Qt warns about this is not known.

### 2026-12-26 — A repeating QML `Timer` with interval 0 never fires

**Observed:** `kef-now profile` and `kef-now eq-all` never got an answer in the shell; the same core did in node. The request for the inputs' profiles never went out: it waits for `Rx.timer(0, 30000)`.
**Where:** Quickshell 0.3.2, Qt 6.12.1.
**Mental model said:** Interval 0 fires as soon as possible, repeating or not, as `setInterval(fn, 0)` does.
**Possible cause (unverified):** Not known; it is inside Qt's `Timer`.
**Clean repro:** Five `Timer`s in a `ShellRoot`, counted for a second, run twice: interval 0 without repeat fired once, **interval 0 with repeat 0 times**, interval 1 with repeat 941 times.
**Status:** explained (worked around). RxJS starts every timer as a repeating one, `timer(0)` too. `core/timers.js` asks for at least 1 ms when it repeats; `tests/rx-shell.sh` checks `timer(0)` in the shell.

### 2026-12-26 — Qt's messages are missing when there is no terminal (Arch)

**Observed:** `tests/qml/render.sh` failed without a word: `console.log` of Qt's `qml` program was not in the redirected output. With `QT_FORCE_STDERR_LOGGING=1` it was.
**Where:** Qt 6.12.1 from Arch's packages.
**Possible cause (unverified):** Qt built with journald support writes there when stderr is not a terminal.
**Status:** worked around: the scripts in `tests/qml` set that variable.

### 2026-12-26 — A list inside a Repeater's `modelData` is not an `Array`

**Observed:** The Profiles tab showed "Used by undefined". For a list inside `modelData`, `Array.isArray` is false, while `length` and `map` are there; for the same list read directly from the property it is true.
**Where:** Quickshell 0.3.2 and the `qml` program, Qt 6.12.1. The same window test did not report it in the cloud container (Qt 6.4).
**Clean repro:** A `Repeater` over `[{ detail: { args: [["a", "b"]] } }]`; log `Array.isArray(modelData.detail.args[0])`.
**Status:** explained (worked around): `tr` in `EqWindow.qml` goes by `length`.

### 2026-12-26 — Many EQ fields in one write: the speaker loses some of them again

**Observed:** `kef-now profile apply` failed with "the speaker did not take wallMode, trebleAmount, …". The signed write of `kef:eqProfile/v2` was answered with 200. All new values were there after about 65 ms; 60 to 170 ms later up to seven of nine had their old value again, not the same ones each time, and it stayed so.
**Where:** LSX II LT, firmware 2.2.91. Seen in most writes that changed 5 to 9 fields; writes that changed 1 or 2 held.
**Mental model said:** The block is taken as a whole.
**Possible cause (unverified):** The speaker applies the fields one by one and each step writes the block back with old values of the others.
**Clean repro:** Write a block with nine changed fields and read it every 50 ms for 2 seconds.
**Status:** worked around in `writeEq` (`core/effects/eq.js`): what was lost is sent again until it holds. In 7 of 7 tries it held after 2 to 5 writes, 0.6 to 1.2 s. One field per write also held in 7 of 7, in up to 1.6 s.
