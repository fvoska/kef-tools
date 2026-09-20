# KEF Knob: standalone ESP32-S3 hardware controller

> **Superseded 2026-09-20, same session.** After this doc was written the
> owner redirected the work: instead of a standalone kef-tools firmware app
> (no companion server, full from-scratch Roon+KEF client on the ESP32-S3),
> the plan is now to **contribute a KEF-volume feature directly to
> `muness/roon-knob`** (a mature, hardware-tested firmware for this exact
> board that already does everything except KEF-specific volume) — see the
> forked branch for the actual implementation. The hardware facts in §3 and
> the prior-art analysis in §2 remain accurate and were reused for that
> work; §4 onward describes an architecture that was **not** built. Kept
> here as a research record rather than deleted.
>
> Original status line follows unedited.
>
> Date: 2026-09-20. Status: design, not started. Owner request: build firmware
for a [Waveshare ESP32-S3-Knob-Touch-LCD-1.8](https://www.waveshare.com/wiki/ESP32-S3-Knob-Touch-LCD-1.8)
(round 360×360 touch LCD + rotary knob) that shows Roon now-playing metadata
and album art, offers Roon transport (play/pause/prev/next), and turns the
knob into the KEF speaker's volume control — all directly on the device.

## 1. Goal

A pocket-sized desk dial that:

- Registers itself with the user's Roon Core as a Roon extension (like KEF
  Now on macOS/Windows already does) and lets the user pick a Roon zone.
- Shows that zone's title / artist / album / cover art / play state on the
  round display.
- Tap the screen: play/pause. Swipe left/right: next/previous track.
- Turn the knob: `player:volume` on the KEF speaker, over the KEF HTTP API
  documented in `docs/api/`. Volume is the one thing that never goes through
  Roon — same rule the macOS/Windows apps already follow (see
  `docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md` §1) —
  because the speaker is the single source of truth for its own level and
  the KEF path has no pairing dependency.

**Explicit owner decision (2026-09-20): no companion server.** The firmware
*is* the Roon extension — SOOD discovery and the MOO/WebSocket session run
on the ESP32-S3 itself, and it calls the KEF speaker's HTTP API directly. No
Docker container, no bridge service, nothing else needs to run. This is the
opposite of the reference project below, which deliberately moved the Roon
client into an off-box "control service" — we're choosing the
self-contained, no-extra-device shape instead, at the cost of implementing
the Roon protocol logic in C on the ESP32-S3 instead of reusing an
off-the-shelf server.

Out of scope for v1: KEF now-playing as a fallback source when no Roon zone
is selected (the macOS app's `PlaybackResolver` pattern — worth revisiting
later, tracked as an idea below); LMS/OpenHome/Chromecast sources; EQ/DSP
controls; OTA updates; battery-powered operation (build for USB power first,
battery support is a stretch goal); multi-speaker/multi-zone grouping.

## 2. Prior art consulted

Two repositories were read for hardware and protocol facts (not code-copied
into this repo — see §2.3 for why):

### 2.1 `muness/roon-knob` ("HiPhi Dial")

A mature (Beta), hardware-tested ESP-IDF firmware for **this exact board**,
already doing Roon/LMS/OpenHome zone control with album art, velocity-aware
volume, WiFi provisioning, and OTA. Its docs (`docs/esp/*.md`) are the
source for most hardware facts in §3 below — pin numbers, the CST816 touch
register map, the encoder polling approach, the LVGL memory split. Its
architecture deliberately moves the actual Roon/LMS/OpenHome client into an
off-box "Unified Hi-Fi Control" service (Docker container) and has the ESP32
talk a small HTTP/mDNS protocol to that service — the opposite of the
"no companion server" decision above.

Current license: PolyForm Noncommercial 1.0.0 (own personal/hobby use is a
permitted purpose under that license; versions ≤ v2.2.2 were MIT). Because
of the noncommercial terms and because this repo wants to keep its own
license posture simple, **no source from `roon-knob` is copied into this
app** — only hardware facts (GPIO numbers, I2C addresses, timing constants),
which are unprotectable facts about the board, not expression. Where a fact
below came from this project and hasn't been independently confirmed against
our own unit, it's marked **rumored (roon-knob)** per this repo's
observe-first convention (`README.md` "Convention: observe first, theorise
after") — treat it exactly like a community-sourced KEF endpoint claim.

### 2.2 `EmbeddedWizardGUI/ESP32-S3-Knob-Touch-LCD-1.8-EN`

A maker build environment wrapping Waveshare's own demo BSP components
(`components/lcd_touch_bsp`, `components/user_encoder_bsp`, `components/i2c_bsp`)
for the same board, under a commercial GUI toolkit (Embedded Wizard) but with
the low-level BSP looking like a fairly direct port of Waveshare's official
Arduino/ESP-IDF demo (see `docs/api/...` no — see the board's own wiki PDF,
section "ESP-IDF Demo" / "08_LVGL_Test"). Used here only to cross-check the
touch/encoder function names and confirm the `cst816`-style register read
shape independently of `roon-knob`. Its `PlatformPackage/License.txt`
(Embedded Wizard's own commercial EULA) governs its generated GUI code, which
we don't use at all — only the two small, generic-looking BSP headers were
glanced at for confirmation.

### 2.3 What we reuse vs. reimplement

| Layer | Source | Reuse strategy |
| --- | --- | --- |
| Roon SOOD discovery + MOO framing + zone JSON shape | **This repo's own** `docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md` §2, verified against a real Roon Core in 2026-09-15 (Swift implementation already shipped in `apps/macos/Sources/RoonKit`) | Port the wire format 1:1 to C. This is our own prior verified work, no license question. |
| KEF HTTP API (`getData`/`setData`, volume envelope) | **This repo's own** `docs/api/overview.md`, `docs/api/paths/player-volume.md`, `tools/kef.py`, verified against a real LSX II LT 2026-09-11 | Port `tools/kef.py`'s three functions (`get_data`, `set_data`, `wrap`) to C almost line for line — it's ~50 lines and it's ours. |
| Board pin mapping, CST816 register layout, encoder quadrature decode, LVGL memory split, hostname/mDNS gotchas | `muness/roon-knob` docs (prose facts only, see §2.1) | Re-derive our own C from the *described* behavior/facts, not copied source. All such facts are flagged **rumored (roon-knob)** below until confirmed on our own unit. |
| JSON parsing | [cJSON](https://github.com/DaveGamble/cJSON) (MIT) | Vendored verbatim (unmodified upstream file), same library ESP-IDF's own `json` component wraps. Used both on-device and in host unit tests. |

## 3. Hardware (Waveshare ESP32-S3-Knob-Touch-LCD-1.8)

From the board's own wiki (`ESP32-S3-Knob-Touch-LCD-1.8 - Waveshare Wiki.pdf`,
retrieved 2026-09-20) plus the cross-checked prior art in §2:

- **MCU used by this firmware: ESP32-S3** only (WROOM-1, R8, 8 MB PSRAM,
  dual-core LX7 @ 240 MHz, WiFi + BLE 5.0). The board also carries a second,
  independent **ESP32** (classic-BT capable) wired to the S3 over UART,
  used by Waveshare's stock demo and by `roon-knob`'s now-removed Bluetooth
  mode for AVRCP/A2DP metadata. **We ignore the second chip entirely** — our
  metadata comes from Roon over WiFi, so Classic Bluetooth is never needed.
  A USB-C "flip to reprogram the other chip" quirk exists (CH445P USB
  switch) — irrelevant to us since we only ever flash the S3 side (whichever
  orientation the wiki's FAQ says reaches the S3's own USB-CDC/UART0).
- **Display:** round 360×360, 16-bit RGB565, driven over QSPI. Controller
  reported as SH8601 (**rumored (roon-knob)**; the board is also sold with
  variant panels, must confirm against the actual unit's silkscreen/schematic
  before finalizing `esp_lcd_new_panel_*` vendor init — see §8).
- **Touch:** CST816-family capacitive controller, I2C address `0x15`
  (**rumored (roon-knob)**), single-point, 7-byte register read at `0x00`
  (gesture id, event, point count, X hi/lo, Y hi/lo).
- **Rotary encoder:** quadrature, two plain GPIOs, no dedicated peripheral —
  polled in software (**rumored (roon-knob)**: channel A/B pins).
- **Haptics:** DRV2605 over I2C (shared bus with touch) — nice-to-have for a
  "step" click on volume changes; not required for v1.
- **Backlight:** PWM (LEDC) on a GPIO — used for dim/sleep power management.
- **Storage:** microSD (SPI/SDMMC) — not needed for v1 (no local media).
- **Battery:** PH1.25 connector, 3.7–4.2 V LiPo, resistor-divider ADC
  monitoring — deferred; v1 targets USB power.

### 3.1 Pin table (all **rumored (roon-knob)** pending hardware verification)

| Function | GPIO | Notes |
| --- | --- | --- |
| QSPI SCLK | 13 | |
| QSPI DATA0 | 15 | |
| QSPI DATA1 | 16 | |
| QSPI DATA2 | 17 | |
| QSPI DATA3 | 18 | |
| LCD CS | 14 | active low |
| LCD RST | 21 | active low |
| Backlight PWM | 47 | LEDC, 0–255 |
| I2C SDA (touch + haptics) | 11 | |
| I2C SCL (touch + haptics) | 12 | |
| Encoder channel A | 8 | internal pull-up |
| Encoder channel B | 7 | internal pull-up |

These numbers must be re-verified against the schematic in
`ESP32-S3-Knob-Touch-LCD-1.8-schematic.zip` (linked from the wiki) or by
continuity/probing on the owner's own unit before first bring-up — see the
plan's hardware-verification task. Until then, treat every pin as a
hypothesis, exactly like an unverified KEF endpoint.

## 4. Software architecture

ESP-IDF (C), not Arduino: the project already leans toward typed,
test-covered code (see the macOS/Windows apps' `KefKit`/`RoonKit` split);
ESP-IDF's component model lets us mirror that — pure protocol logic in
portable, host-testable C components, ESP-IDF/hardware glue kept thin and
separate.

```
apps/esp32-knob/
├── CMakeLists.txt                (ESP-IDF project)
├── sdkconfig.defaults
├── partitions.csv
├── main/                         (app_main, task wiring, LVGL UI, input dispatch)
├── components/
│   ├── kef_client/                portable: KEF getData/setData envelope + volume ops
│   ├── roon_client/                portable: SOOD codec, MOO framing, RoonZone JSON model, session state machine
│   ├── cjson/                      vendored DaveGamble/cJSON (MIT), unmodified
│   └── platform/                   ESP-IDF only: platform_http_idf.c, wifi, mDNS-free SOOD UDP socket, display/touch/encoder BSP
├── pc/                            host build for the two portable components' unit tests
│   ├── CMakeLists.txt
│   └── (fakes for platform_http, platform_udp used only by tests)
└── README.md
```

**Portable vs. platform split**, same reasoning as `roon-knob`'s
`platform_http.h` abstraction (§2, `platform/platform_http.h`) and as this
repo's own `KefKit`/`RoonKit` (no I/O in the parseable/encodable core):

- `kef_client` and `roon_client` depend only on libc + cJSON + two tiny
  injected interfaces (`platform_http_get/post`, `platform_udp_*`) they
  don't implement themselves. Every encode/parse/decide function is a pure
  function of its inputs. This is what makes them buildable and unit-tested
  with plain `gcc` on the host (no ESP-IDF toolchain needed), matching how
  this session verified the logic (see plan, Task 2 and Task 3).
- `components/platform` implements those two interfaces on top of
  `esp_http_client` and BSD sockets, plus everything genuinely hardware
  (display/touch/encoder/backlight/WiFi/provisioning). This layer is
  ESP-IDF-only and cannot be unit tested without the toolchain and real
  hardware — see §8, "What this session could not verify."

### 4.1 `kef_client`

Directly ports `tools/kef.py`:

```c
typedef enum { KEF_I32, KEF_BOOL, KEF_STRING } kef_value_type_t;
typedef struct {
    kef_value_type_t type;
    union { int32_t i32; bool b; const char *str; } as;
} kef_value_t;

int kef_get_value(const char *base_url, const char *path, kef_value_t *out);   // roles=value
int kef_set_value(const char *base_url, const char *path, kef_value_t value);  // roles=value
```

`kef_get_value`/`kef_set_value` build the exact request shapes from
`docs/api/overview.md` (`GET /api/getData?path=<p>&roles=value` →
`[{"type":"i32_","i32_":30}]`; `POST /api/setData` body
`{"path":<p>,"roles":"value","value":{"type":"i32_","i32_":30}}`) and parse
the typed envelope (`i32_`, `bool_`, `string_` — the three tags `wrap()`
already handles; other tags are out of scope until something needs them).
`kef_set_volume(base_url, int volume)` and `kef_get_max_volume(base_url)`
are thin wrappers over `player:volume` and
`settings:/kef/host/maximumVolume`, clamping to `[0, max]` before writing
(the speaker's own documented range, `docs/api/paths/player-volume.md`).
HTTP errors and the documented `CMAbstractWorker::invalidPath` 500 both
surface as a non-zero return code; the caller (encoder dispatch) treats any
failure as "no-op, try again next tick" rather than retrying synchronously
(mirrors `docs/quirks.md`'s note that AirPlay can silently revert a write —
we don't fight that from the knob, we just reflect the speaker's own
`player:volume` back on the next poll, same principle as the macOS app's
"speaker is authoritative" stance).

### 4.2 `roon_client`

Ports `docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md` §2's
wire format to C, function-for-function against the same reference facts
(not the Swift source):

- `sood_query_encode()` / `sood_message_parse()` — same byte layout
  (`"SOOD" 0x02 'Q'`/`'R'`, TLV properties, `0xFFFF` = null value),
  multicast `239.255.90.90:9003` + broadcast `255.255.255.255:9003`,
  service id `00720724-5143-4a9b-abac-0e50cba674bb`.
- `moo_message_encode()` / `moo_message_parse()` — `MOO/1 <VERB> <name>`
  header block, `Request-Id`, optional `Content-Length` +
  `Content-Type: application/json`, blank line, body. Parse returns failure
  (not a crash) on any malformed frame, same as the Swift version, so the
  caller can close and reconnect.
- `roon_zone_t` parsed from the `Subscribed`/`Changed` JSON body via cJSON:
  `zone_id`, `display_name`, `state`, `is_play/pause/next/previous_allowed`,
  and `now_playing` (`title`/`artist`/`album` from `three_line`, `image_key`,
  `length`, `seek_position`). Every field optional, same tolerant-parsing
  rule as the Swift model.
- `roon_session_t` — a small explicit state machine (`SEARCHING`,
  `CONNECTING`, `AWAITING_APPROVAL`, `REGISTERED`, `SUBSCRIBED`,
  `DISCONNECTED`) driven by a caller-supplied transport (the platform layer
  owns the actual TCP/WebSocket socket and UDP socket; `roon_client` only
  produces "send this frame" / "here's what changed" — the same
  dependency-injection shape as `MooConnection`/`RoonSession` in the Swift
  code, so the state machine itself is host-testable against a fake
  transport, mirroring `RoonSessionTests` + `FakeMooSocket`).
- Cover art: fetched by the platform layer as a plain HTTP GET to
  `<http_base>/api/image/<image_key>?scale=fit&width=200&height=200` (200px
  chosen for the 360×360 panel's now-playing thumbnail — big enough to look
  sharp, small enough to decode+hold in PSRAM comfortably, see §5) and
  handed to the platform's JPEG decode (`tjpgd`, already vendored in
  ESP-IDF) → `lv_img_dsc_t` RGB565 buffer.

On-device transport for the WebSocket: `esp_websocket_client` (ESP-IDF
managed component) configured for binary frames, matching the reference
client's wire behavior documented in the spec (§2, "binary frames out, text
or binary in").

Reconnect/backoff, approval-grace timing (1.5 s), and the SOOD discovery
retry (10 s) are copied as *behavior*, not code, from the same spec — these
are our own previously-verified constants, safe to reuse outright.

### 4.3 Extension identity

Same identity as the other two apps for a consistent Roon Settings →
Extensions list, but its own `extension_id` so it can be enabled/paired
independently: `extension_id = com.fvoska.kefknob`, `display_name = "KEF
Knob"`, `publisher = "Filip Voska"`, `email = "noreply@local"`,
`required_services = ["com.roonlabs.transport:2"]`,
`provided_services = ["com.roonlabs.ping:1"]`. Token persisted in NVS
(`nvs_open("roon", ...)`, key `token_<core_id>` — mirrors
`UserDefaultsRoonTokenStore`'s per-core-id keying).

### 4.4 Input → action mapping

| Input | Action |
| --- | --- |
| Turn knob | `kef_set_volume(current ± step)` immediately, optimistic UI update, reconciled on the next `player:volume` poll |
| Tap screen | Roon `transport:2/control` `playpause` for the selected zone |
| Swipe left | Roon `control` `next` |
| Swipe right | Roon `control` `previous` |
| Long-press screen | Zone picker (list from the last `Subscribed`/`Changed` zones) |

v1 polls `player:volume` on a slow timer (e.g. 2 s) rather than opening the
KEF event queue (`docs/api/events.md`) — simpler, and volume-from-elsewhere
(app, IR remote) syncing within 2 s is an acceptable v1 tradeoff; switching
to the event queue is a natural v1.1 (tracked in §7).

### 4.5 WiFi provisioning

SoftAP + captive portal on first boot (SSID `kef-knob-setup`, matching the
shape described in `muness/roon-knob`'s README — a generic, unoriginal
pattern, not project-specific code), credentials in NVS. No cloud, no app —
a plain HTML form served from the ESP32 itself.

## 5. Memory plan

8 MB octal PSRAM, per §2.1's documented split-pool lesson (their bring-up
already paid the "LVGL's fixed internal pool fights BLE" tax so we don't
have to rediscover it):

- LVGL: small internal pool (24 KiB) + PSRAM expansion pool (64–96 KiB,
  tuned once real screens exist), registered via `lv_mem_add_pool()` after
  `lv_init()`.
- Two partial-render DMA draw buffers in internal SRAM (rows, not full
  frame — 360×24×2 bytes ≈ 17 KiB each to start; tune against measured
  free-block size on real hardware).
- Decoded cover art (200×200 RGB565 ≈ 80 KiB) and the JPEG response body
  live in PSRAM, freed as soon as the LVGL image object is created from
  them (never keep the compressed body once decoded).
- We don't run classic BT or NimBLE, so we don't inherit `roon-knob`'s
  BLE-vs-LVGL contention — one less constraint than their design had to
  solve for.

## 6. Testing

- **Host unit tests** (`apps/esp32-knob/pc/`, plain `gcc`, no ESP-IDF
  toolchain required — this session verified logic this way since the
  sandbox has no `idf.py`/xtensa toolchain installed):
  - `kef_client`: envelope encode/decode for `i32_`/`bool_`/`string_`,
    volume clamping to `[0, max]`, the documented `getData` array-wrapper
    vs. `setData` scalar-body shapes, the `CMAbstractWorker::invalidPath`
    500 surfacing as an error not a crash.
  - `roon_client`: SOOD query byte-exact encode, parse of a captured-shape
    SOOD response, MOO encode/parse round trip (with and without a body,
    malformed-frame rejection), zone JSON parsing against a fixture (same
    fixture shape as `RoonKitTests/Fixtures/zones-subscribed.json`, ported
    to a local copy since license/ownership is entirely ours), the
    reconnect state machine against a fake transport.
- **Hardware bring-up** (cannot be done in this environment — no ESP-IDF
  toolchain, no physical board, no network path to a real Roon Core or KEF
  speaker): pin verification, display/touch/encoder BSP, WiFi + SOOD
  multicast on real hardware, actual Roon pairing, actual KEF volume
  writes. See plan Task 6 and §8.

## 7. Ideas parked for later

- KEF now-playing as fallback when no Roon zone is selected, mirroring the
  macOS/Windows `PlaybackResolver` (`docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`).
  Skipped for v1 to keep the display's data source single (Roon only)
  while the on-device Roon client is new and unverified.
- Switch volume sync from polling to the KEF event queue
  (`docs/api/events.md`).
- Velocity-sensitive volume (turn fast = bigger steps) — `roon-knob` proved
  this out; revisit once the plain quadrature decode works.
- Haptic click on volume step via DRV2605.
- Battery operation + charge status.
- OTA updates.

## 8. What this session could not verify

No ESP-IDF toolchain (`idf.py`, xtensa-esp32s3-elf-gcc) is installed in this
sandbox, no physical board is attached, and there's no network path from
here to a real Roon Core or KEF speaker. Concretely, this means:

- The firmware's ESP-IDF-specific code (`components/platform`, `main/`) is
  written but **not build-verified** — it may not compile as-is against a
  real ESP-IDF checkout and will need iteration once built on real
  tooling.
- Every pin number and I2C address in §3.1 is a hypothesis sourced from a
  community project (§2.1), not measured on this owner's actual unit.
- The Roon SOOD/MOO port is behaviorally faithful to our own previously
  hardware-verified spec, but has never itself been run against a live
  Roon Core from an ESP32 — WiFi UDP multicast behavior, WebSocket client
  quirks, and timing can all differ from the Swift implementation's
  `URLSessionWebSocketTask`/BSD-socket behavior on macOS.
- The KEF HTTP calls reuse an already-verified protocol, but have not been
  re-tested from this specific HTTP client (`esp_http_client`) against the
  real speaker.

Only the two portable components' logic (§6, host unit tests) is actually
verified in this session. Hardware bring-up is real work still to do with
the physical board in hand.
