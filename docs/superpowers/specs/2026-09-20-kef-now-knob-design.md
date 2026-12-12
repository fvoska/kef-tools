# KEF Now Knob: custom ESP32-S3 firmware for a Waveshare knob display

Date: 2026-09-20. Status: plan for review. Nothing below has been built or
run against real hardware. Every claim carries one of these tags:

- **observed here** — already verified against the real speaker or a real
  Roon Core elsewhere in this repo (`docs/api/`, the Roon spec below); not
  re-verified for this doc.
- **community-documented** — read from a third-party open-source project
  for this exact board (not Anthropic's or Waveshare's own words); not
  independently reproduced on a unit here.
- **to verify** — expected from experience or community precedent, not yet
  exercised on this hardware.
- **decision** — an open choice for the owner; a recommendation is given.

The owner's target hardware is the Waveshare **ESP32-S3-Knob-Touch-LCD-1.8**
(`https://www.waveshare.com/wiki/ESP32-S3-Knob-Touch-LCD-1.8`). That wiki
page could not be fetched from this session — outbound access to
`www.waveshare.com` is blocked by this sandbox's egress proxy — so §2's
specs come from third-party projects for the same board (listed in §14)
instead of the vendor page. **Before ordering anything or committing to
a pin map, read the linked wiki page yourself and diff it against §2**;
this is exactly the repo's own rule in the root README ("observe first,
theorise after") applied to hardware, not just the speaker API.

The existing apps are the reference for behaviour and for how much of the
protocol work is already done: `apps/macos/README.md`, the Windows plan
(`docs/superpowers/specs/2026-09-17-kef-now-windows-design.md`), and the
speaker/Roon protocol docs (`docs/api/`,
`docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`). Anything
about the speaker or Roon protocol below is already observed there and is
not re-tagged.

## 1. Goal

Replace the stock firmware entirely with custom firmware that turns the
knob into a dedicated physical controller for one KEF speaker and one Roon
zone:

- **Rotate the knob** → speaker master volume (`player:volume`), the same
  path the macOS/Windows apps and the physical remote use — not a local
  Bluetooth/USB volume control, so it works whatever input is playing.
- **Round display** → now-playing (cover art, title, artist), sourced from
  a Roon zone the same way the desktop apps' `PlaybackResolver` picks
  Roon over the speaker's own metadata.
- **Tap the display** → play/pause; a second gesture (§7.1) reaches
  previous/next.
- **A sub-menu** → input source (`settings:/kef/play/physicalSource`):
  network, Bluetooth, TV/optical, USB, i.e. the same five values the
  macOS `SourcesView` shows for this speaker.

Not in scope for v1: multi-speaker, multi-zone switching from the device,
EQ/DSP controls, the haptic motor, the microphone, the 3.5 mm audio
output, on-device audio playback, battery operation as a design goal (see
§8). This is a wired desk accessory, not a portable remote.

## 2. Hardware (ESP32-S3-Knob-Touch-LCD-1.8)

**community-documented**, primarily from
`IngoDuesentrieb/esp32-s3-knob-hardware-explorer` (a from-scratch hardware
probe of this exact board), cross-checked against
`nkinnan/Waveshare-ESP32-S3-Knob-Touch-LCD-1.8_and_Guition-K5-Knob-Series`
(an ESPHome config for it) and the "360×360 round touch display" figure
from `EmbeddedWizardGUI/ESP32-S3-Knob-Touch-LCD-1.8-EN`:

| Part | Detail |
|---|---|
| SoC | ESP32-S3-WROOM-2, N16R8: dual-core 240 MHz, 16 MB flash, 8 MB PSRAM in Octal SPI mode |
| Display | ST77916 driver, 1.8″ round panel, 360×360, QSPI (`CS`=14, `PCLK`=13, `D0`–`D3`=15–18, `RST`=21) |
| Touch | CST816 capacitive controller, I²C address `0x15`, shared bus `SDA`=11, `SCL`=12 |
| Rotary encoder | Mechanical quadrature, `A`=GPIO8, `B`=GPIO7. **No push button** on the knob itself — confirmed independently by two of the third-party projects, so tap gestures on the touch panel are the only "click" input (§7.1) |
| Backlight | PWM, GPIO47 |
| Audio out | PCM5100A I²S DAC → 3.5 mm jack; `BCLK`=39, `WS`=40, `DOUT`=41, enable=GPIO0 — unused in v1 |
| Microphone | PDM, `CLK`=45, `DATA`=46 — unused in v1 |
| Haptics | DRV2605 LRA driver, I²C `0x5A` — optional, see §7.4 |
| Power | 800 mAh 3.7 V LiPo pad; battery-voltage ADC on GPIO1 (÷2 divider, ~4.3 V at "full" reading on the divider) |
| USB | One USB-C port through a CH334 hub: one leg to a CH343 USB-UART bridge (flashing/logging with any serial tool), one leg to the ESP32-S3's own native USB (OTG/JTAG) |

Flashing is a standard `idf.py -p <port> flash` (or `esptool.py`) over the
CH343 serial leg; **to verify** which of the two USB legs enumerates by
default and whether a BOOT-button-equivalent (a GPIO0 strap, since there
is no physical button) is needed to enter download mode — the schematic
in `esp32-s3-knob-hardware-explorer` should answer this before the first
flash attempt.

### 2.1 Existing open-source firmware for this board (read before writing driver code)

Do not re-derive the ST77916/CST816/encoder bring-up from a datasheet.
At least four independent open-source firmwares already run on this exact
board and are worth reading first, most relevant first:

- `IngoDuesentrieb/esp32-s3-knob-hardware-explorer` (C++) — the pin map
  above came from here; likely has working init sequences for the panel,
  touch and encoder already.
- `nkinnan/Waveshare-ESP32-S3-Knob-Touch-LCD-1.8_and_Guition-K5-Knob-Series`
  — ESPHome YAML; useful as a second, independent confirmation of the
  pin map and init quirks even though this project is not using ESPHome
  (§3).
- `teetotum-rs/firmware` (Rust, `esp-hal`) — a full non-Arduino,
  non-ESP-IDF firmware; useful for display/touch/encoder driver
  approach even though the language differs.
- `joshuacant/BlueKnob` (C) — a BLE media remote on this board; useful for
  the encoder ISR and debounce approach specifically, since that project
  also turns knob rotation into a media control.

## 3. Technology choice

**decision, recommended: ESP-IDF (not Arduino, not ESPHome), C, with
LVGL for the UI.**

- **ESPHome** — fastest to a blinking result (a config for this board
  already exists, §2.1), but its Roon-extension protocol (SOOD +
  binary-framed WebSocket MOO, §5) and the KEF HTTP quirks (echo
  suppression, write coalescing, the input-switch cooldown — all
  **observed here** in `KefKit`/`RoonKit`) have no ESPHome component and
  would have to be written as a custom ESPHome external component in C++
  anyway, fighting the framework's YAML/entity model for something that
  is not a sensor or a switch. Rejected for the same reason the Windows
  plan rejected sharing a cross-language core: the project-specific
  protocol logic dominates, and a framework built for a different shape
  of problem does not pay for itself.
- **Arduino (ESP32 Arduino core)** — easier HTTP/WebSocket/JSON libraries,
  but weaker control over the QSPI panel driver and PSRAM configuration
  than ESP-IDF's own `esp_lcd` component, and no benefit here since this
  project writes its own protocol layer either way (as `KefKit`/`RoonKit`
  do on the other two platforms).
- **ESP-IDF (C) — recommended.** Native `esp_lcd` panel API (once a
  ST77916 panel driver exists or is ported — **to verify**, §12 spike 1),
  `esp_websocket_client` for the Roon MOO transport, BSD sockets for the
  SOOD UDP query (`lwip` supports multicast), `cJSON` for MOO bodies
  (already vendored in ESP-IDF), NVS for settings, `esp_http_client` for
  the KEF HTTP API. LVGL via `esp_lvgl_port` for the round-display UI —
  LVGL has first-class support for round displays and circular widgets
  (arcs, meters), which is exactly the volume-ring UI in §7.

This mirrors the repo's existing rule: **port the protocol logic, don't
share a cross-language core, and don't fight the platform's own idioms**
(`docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` §3). The
SOOD codec, the MOO framing, the KEF `getData`/`setData` client and the
event/coalescing rules get a third, C, implementation — following the
same file-for-file mirroring the Windows port used for `KefKit`/`RoonKit`,
adjusted for C's lack of classes (structs + free functions).

## 4. Architecture and repo layout

```
firmware/kef-knob/
├── CMakeLists.txt                   # ESP-IDF project
├── sdkconfig.defaults               # PSRAM octal mode, WiFi buffers, etc.
├── partitions.csv                   # NVS + app partitions
├── main/
│   ├── kef_knob_main.c              # app_main: init NVS, WiFi, display, then start tasks
│   ├── kefkit/                      # port of Sources/KefKit — no display/network glue beyond esp_http_client
│   │   ├── kef_client.c/.h          # getData / setData / modifyQueue / pollQueue over esp_http_client
│   │   ├── kef_models.h             # PhysicalSource enum, VolumeState, NowPlaying (speaker-native)
│   │   ├── kef_event_loop.c/.h      # long-poll task, backoff 1/2/4/8/15 s (same numbers as macOS/Windows)
│   │   └── kef_store.c/.h           # coalescing (100 ms), echo suppression (2 s), input cooldown (2 s)
│   ├── roonkit/                     # port of Sources/RoonKit
│   │   ├── sood.c/.h                # SOOD UDP codec + query/listen
│   │   ├── moo_message.c/.h         # MOO line-based framing, encode/parse (cJSON bodies)
│   │   ├── moo_socket.c/.h          # esp_websocket_client wrapper, binary frames
│   │   ├── roon_session.c/.h        # discover → connect → register → subscribe_zones → events, reconnect
│   │   └── playback_resolver.c/.h   # same fallback rules as PlaybackResolver.swift (§6)
│   ├── ui/
│   │   ├── lvgl_port_init.c/.h      # esp_lvgl_port + esp_lcd panel (ST77916) + CST816 touch input device
│   │   ├── encoder_input.c/.h       # quadrature ISR → LVGL encoder input device (turn = volume, §7)
│   │   ├── screen_now_playing.c/.h  # cover art, title/artist, volume ring, standby state
│   │   ├── screen_sources.c/.h      # input-source sub-menu
│   │   ├── screen_setup.c/.h        # WiFi provisioning + KEF/Roon address entry
│   │   └── cover_art.c/.h           # fetch + JPEG-decode (via ESP-IDF's jpeg component) + LVGL image cache
│   ├── provisioning.c/.h            # esp_wifi_provisioning (SoftAP + captive portal, §9)
│   └── settings.c/.h                # NVS-backed settings (kef_host, roon_core, roon_zone_id, roon_token)
├── components/
│   └── st77916_cst816_panel/        # vendored/ported display+touch driver if not upstreamed in esp_lcd (§12 spike 1)
└── README.md
```

Two FreeRTOS tasks own the network protocols (KEF event loop, Roon
session), matching the "no UI thread does network work" rule from the
other two apps; both post to a small queue that the LVGL task (which
must run on one core, per `esp_lvgl_port`'s own rule) drains on its own
tick. Settings are snapshots + events into that queue, the same shape
`SpeakerStore`/`RoonStore` already use.

## 5. Roon integration — same protocol, C on ESP-IDF

Facts below are **observed here**
(`docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md`):

- Discovery: SOOD query (`"SOOD" 0x02 'Q'` + fields) sent to multicast
  `239.255.90.90:9003` and broadcast `255.255.255.255:9003`; replies
  (`"SOOD" 0x02 'R'`) carry `http_port` (usually 9330) and the core id.
  ESP-IDF's `lwip` needs `IP_MULTICAST` and `CONFIG_LWIP_IGMP` enabled to
  join and to send to a multicast group — **to verify** that the default
  `sdkconfig` already has these on (menuconfig has an IGMP option under
  "LWIP"); if not, `sdkconfig.defaults` needs it.
- Transport: WebSocket at `ws://<host>:<http_port>/api`, binary frames,
  MOO line framing (`MOO/1 REQUEST <name>` + headers + JSON body).
  `esp_websocket_client` supports binary frames and a raw send; the MOO
  codec itself (`moo_message.c`) is a straight, allocation-light port of
  `MooMessage.swift` — string building into a fixed buffer, since this
  runs on a memory-constrained device (see §11 on PSRAM budgeting for
  cover art, which is the actually large allocation).
- Registration: `register` with `required_services:
  ["com.roonlabs.transport:2"]`; first run gets no reply until the user
  clicks Enable under Roon → Settings → Extensions, exactly as on the
  desktop apps — the knob's setup screen (§9) must show a "waiting for
  Roon approval" state, not a spinner that looks stuck.
- Subscribe: `subscribe_zones {subscription_key: 0}`; the initial
  `Subscribed` message and later `zones_changed` deltas both flow through
  `playback_resolver.c`, which needs the same fallback order as
  `PlaybackResolver.swift` (§6 of this doc).
- Cover art: plain HTTP GET,
  `http://<host>:<http_port>/api/image/<key>?scale=fit&width=300&height=300`.
  **decision:** request a size matched to the panel instead of 300×300 —
  `width=360&height=360` (the panel's native resolution) avoids an
  upscale on-device; JPEG decode + LVGL `lv_img` display, with the decode
  buffer sized for 360×360 (§11).
- Token persistence: NVS, one blob keyed by core id → token, same shape
  as macOS `roonTokens` / Windows `RoonTokens`.
- Watchdog: reconnect after 45 s of silence (**observed here**, same
  number as the other two apps) — a FreeRTOS timer resets the WebSocket
  task's watchdog counter on every inbound frame (including Roon's own
  pings).

Only one Roon zone is supported, chosen once during setup (§9) and stored
in NVS as `roon_zone_id`; there is no on-device zone picker beyond setup,
because there is no keyboard and a name-matching text list on a 360×360
round screen is exactly the kind of UI this device should not attempt for
a one-time choice — provisioning happens from a phone (§9), which can show
a normal list.

## 6. Fallback rules (ported from `PlaybackResolver.swift`)

Same order, **observed here**: show the speaker's own now-playing data
when no Roon zone is configured, the Core is unreachable, the configured
zone has disappeared (grouped away, Core restarted), the speaker is on a
physical input (Bluetooth/optical/USB/TV), or the Roon zone is
paused/stopped while the speaker itself reports something else playing
(AirPlay, Spotify Connect). Otherwise Roon's title/artist/cover art win,
including a paused Roon zone — this is what lets turning the volume knob
or tapping play resume an AirPlay stream Roon was the source of, the same
behaviour documented in `apps/macos/README.md`.

## 7. UI on a 360×360 round touch panel

### 7.1 Home screen (now playing + volume)

The knob's one physical affordance is rotation with no click, so the
home screen design puts everything reachable from that on the rim and
everything else behind a tap:

- **Center:** cover art (from Roon, or a placeholder input glyph on a
  physical source — same rule as `NowPlayingView`'s placeholder), circular
  crop to match the panel, ~220 px so a ring fits around it.
  Title/artist as two lines of scrolling (marquee, LVGL label long-mode)
  text below the art if they don't fit.
- **Ring around the art:** an LVGL `arc` widget, 0…`maximumVolume`
  (**observed here**, `settings:/kef/host/maximumVolume`), filled to the
  current volume. Turning the knob moves this arc directly (no menu to
  enter) and writes `player:volume` through the same 100 ms
  write-coalescing rule `SpeakerStore.setVolume` uses (**observed here**)
  — the encoder ISR only updates a debounced counter; the LVGL/UI task
  applies it to the arc and schedules the coalesced write.
- **Tap the art:** play/pause (`player:player/control`, role `activate`),
  the single most common action, on a physical source this instead shows
  a short "no transport on this input" toast (same rule as
  `TransportAvailability`, **observed here**).
- **Swipe left/right across the art:** previous/next track, when Roon is
  the active source (transport is read-only on the speaker's own AirPlay
  path per the AirPlay pause quirk, **observed here**,
  `apps/macos/README.md` §"AirPlay pause = stop"). **decision:** swipe
  gesture vs. two small tap-targets either side of the art (skip-back /
  skip-forward icons) — a gesture is cleaner on a round display with no
  room for icons without shrinking the art; recommendation is the swipe,
  with the icons kept as a fallback if gesture detection proves fiddly
  in spike 2.
- **Swipe up (or a small chevron glyph at the bottom of the ring):** opens
  the input-source sub-menu (§7.2).
- **Long-press anywhere** (touch-and-hold ~800 ms): opens a small settings
  overlay (Wi-Fi status, KEF host, Roon zone name, "Forget and re-pair").

### 7.2 Input-source sub-menu

A second LVGL screen, reached by the swipe/chevron above, `lv_scr_load`
with a slide transition:

- One row per input the speaker currently reports as available — same
  five values the macOS `SourcesView` enumerates for this speaker
  (network, Bluetooth, optical, USB, TV/HDMI) plus whatever
  `settings:/kef/play/physicalSource` (**observed here**) reports beyond
  that list, mirroring the macOS rule of adding an input the speaker
  reports outside the known five (coaxial/aux on other models).
- Selecting a row writes `settings:/kef/play/physicalSource`
  (**observed here**) and returns to the home screen; the row for the
  active input is highlighted. **observed here**: writing an input while
  the speaker is in standby wakes it (status flips to `powerOn` within
  ~6 s), so this menu doubles as the power-on control — no separate power
  button is needed on this device.
- The same 2-second post-switch cooldown the macOS app uses ("changing
  inputs in quick succession confuses the speaker", **observed here**)
  disables the row list briefly after a switch, shown as a dimmed list
  rather than a spinner.
- Tap outside the list, or swipe back down, returns to the home screen
  without changing anything.

### 7.3 Standby / offline / setup states

- **Speaker in standby:** home screen shows the KEF glyph, "Standby", and
  the volume ring dimmed (still shows the last known level, greyed);
  turning the knob or tapping does nothing on the speaker's own power
  (there is no `player:power` path — **observed here**, only
  `physicalSource`), but the input sub-menu still works and wakes it, per
  §7.2.
- **Speaker unreachable:** amber ring, "Reconnecting…", same backoff
  numbers as `EventLoop` (**observed here**: 1, 2, 4, 8, 15 s).
- **No Wi-Fi / no KEF host configured:** setup screen (§9), not the home
  screen.
- **Roon configured but Core unreachable / awaiting approval:** falls
  back to speaker-native now-playing per §6; a small badge (not a full
  screen takeover) shows "Roon: searching…" / "Roon: enable in app", so
  the knob stays usable for volume and inputs while Roon is unavailable.

### 7.4 Haptics (optional, v1.1)

The DRV2605 (§2, community-documented) is not wired into v1: nothing in
this UI needs force feedback to be usable, and adding an I²C haptic
driver is separable scope. If added later, a short "click" pulse on
input-source selection and on reaching `0`/`maximumVolume` on the ring
would be the two places it earns its keep.

## 8. Power

**decision:** treat this as a wired desk device — the KEF speaker itself
is mains-powered and stationary, so a knob that only works next to it
loses nothing by staying on USB-C power. The 800 mAh LiPo pad
(community-documented, §2) is not populated/used in v1: no charge
management, no low-battery UI, no sleep/wake power design. If battery
operation is wanted later, the ADC-based level reading (GPIO1) is cheap
to add, but the display and Wi-Fi radio make a 360×360 always-on knob a
poor battery citizen regardless — worth a separate spike, not part of
this design.

## 9. Provisioning (Wi-Fi, KEF host, Roon Core/zone)

No keyboard and no encoder click means text entry on-device is
impractical, so setup happens from a phone, the same shape as the
desktop apps' first-run screen but over a temporary access point instead
of Bonjour-on-LAN:

- **decision, recommended:** ESP-IDF's `wifi_provisioning` component in
  SoftAP mode: on first boot (no saved Wi-Fi credentials in NVS) the knob
  raises its own AP (`KEF-Knob-XXXX`) with a captive-portal page served
  from the device; the phone's captive-portal browser lists nearby
  networks and takes the password, ESP-IDF's own provisioning protocol
  handles the handshake (**to verify**: exact ESP-IDF version's captive
  portal UX; the component has shipped for several IDF releases with
  minor API changes).
- The same captive-portal page (a small static form served by the
  device's own HTTP server, not a native app) also takes: the KEF
  speaker's IP or hostname (with a "Search" button that, once the knob has
  joined the target Wi-Fi, could reuse the same mDNS confirm approach as
  `SpeakerDiscovery.confirm` — **decision**, v1 can ship with manual IP
  entry only and add discovery later, since the knob lives on the same
  LAN as the speaker and the address rarely changes), and the Roon Core
  address (optional; SOOD discovery can run automatically once Wi-Fi is
  up, same as the desktop apps, with manual override).
- Roon zone selection: once registered with a Core, the setup page (still
  served from the knob, refreshed via a small JS poll) lists the zones
  the `subscribe_zones` reply returned, and the phone picks one — this is
  the "normal list on a phone, not a round screen" call made in §5.
- All of the above persists to NVS (`kef_host`, `roon_core_addr`,
  `roon_zone_id`, `roon_token`); a long-press-based "Forget and re-pair"
  (§7.1) clears it and reboots into provisioning, mirroring the desktop
  apps' Reset button.

## 10. KEF integration specifics

All **observed here** already; the C port keeps the same numbers and
rules as `KefKit`:

- `player:volume` get/set, clamped to `[0, maximumVolume]`
  (`settings:/kef/host/maximumVolume`); writes coalesced to one per
  100 ms, newest value wins, matching `SpeakerStore.setVolume`.
- `settings:/mediaPlayer/mute` for mute — **decision:** v1 has no mute
  affordance in the UI (no obvious gesture for it that doesn't collide
  with §7.1); a mute button next to the ring is a straightforward
  addition once the home screen layout is validated on hardware.
- `settings:/kef/play/physicalSource` for the sub-menu (§7.2).
- Long-poll event loop (`modifyQueue`/`pollQueue`) for external changes
  (remote, KEF Connect app, another controller) so the ring and now
  playing stay in sync without polling; same backoff ladder as the other
  two apps.
- Echo suppression (2 s TTL) so a write this device just made doesn't
  bounce back through the event loop as a phantom external change —
  same rule as `SpeakerStore`.

## 11. Memory budget (why this needs planning on a microcontroller)

Unlike the desktop apps, this runs on 8 MB of PSRAM and ~512 KB of
internal SRAM shared with Wi-Fi/TLS buffers, LVGL's draw buffers and the
JPEG decoder — **to verify** exact headroom once LVGL + `esp_lcd` +
`esp_websocket_client` are all linked in (spike 1, §12). Rough budget to
plan against:

- LVGL frame buffer(s) for a 360×360 panel at 16bpp: ~260 KB per buffer;
  PSRAM-backed, partial-buffer rendering (a fraction of the screen height)
  is the standard `esp_lvgl_port` pattern here to avoid needing two full
  frame buffers.
- Cover art: a 360×360 JPEG from Roon decoded to a 16bpp LVGL image is
  ~260 KB; decode into a PSRAM buffer, one image in flight at a time (no
  cache of previous covers needed for a single-zone device).
- TLS is not needed anywhere in this design (KEF's HTTP API and Roon's
  MOO/image endpoints are both plain HTTP/WS on the LAN, **observed
  here**), which removes what would otherwise be the largest single
  consumer of internal SRAM (mbedTLS session buffers) on this class of
  chip.

## 12. Spikes before building (run first, in order)

All throwaway; record results in this file's "Spike results" section and
in `docs/quirks.md` if anything about the speaker or Roon surprises (the
hardware surprises belong in this doc, since they're specific to this
board, not the KEF/Roon protocols).

1. **Display + touch + encoder bring-up.** Get a working ST77916 panel
   driver under `esp_lcd` (port from `esp32-s3-knob-hardware-explorer` or
   `teetotum-rs` if no upstream `esp_lcd` driver exists for this
   controller — **to verify**), CST816 touch reporting through
   `esp_lvgl_port`'s touch input device, and the quadrature encoder ISR
   feeding an LVGL encoder input device. Gate: a static LVGL demo screen
   renders correctly and rotating the knob moves an on-screen arc.
2. **Gesture reliability on a round capacitive panel.** Confirm LVGL's
   gesture detection (swipe, long-press) works reliably enough on this
   touch controller to support §7.1/7.2 without a physical button as a
   fallback; if not, fall back to on-screen tap targets instead of
   swipes (noted as a decision point in §7.1).
3. **Wi-Fi + SOOD multicast.** Confirm the ESP32-S3's Wi-Fi stack can
   both send to and receive replies from a UDP multicast query on the
   same LAN segment as the Roon Core (IGMP join, §5); confirm the KEF
   speaker's HTTP API answers reliably over the same Wi-Fi radio that's
   also running LVGL touch/encoder polling and the display refresh
   without visible stutter.
4. **MOO over `esp_websocket_client`.** Round-trip a `register` /
   `subscribe_zones` exchange against a real Roon Core from a minimal
   ESP-IDF program (no UI yet); confirms binary WebSocket framing,
   `cJSON` body handling and the token-persistence flow end to end before
   any UI code depends on it.
5. **Memory headroom.** With spikes 1, 3 and 4's components all linked
   into one image, check free heap/PSRAM at idle and while decoding one
   360×360 JPEG; if this is tight, revisit the frame-buffer strategy in
   §11 before writing the rest of the UI against an assumption that
   doesn't hold.

Decision after the spikes: spike 1 finds no working ST77916 `esp_lcd`
driver anywhere → port one from `teetotum-rs` (Rust) or
`esp32-s3-knob-hardware-explorer` (C++) rather than write one from the
datasheet cold. Spike 2 fails → tap-target navigation instead of swipes.
Spike 3 fails on multicast → fall back to the manual Core-address field
only (same escape hatch the desktop apps already have) and drop
auto-discovery for v1. Spike 5 shows insufficient headroom → drop the
partial-buffer LVGL rendering down further, or request Roon cover art at
a smaller size than the panel's native resolution (accepting an upscale).

## 13. Implementation phases

1. **Spikes** (§12).
2. **`kefkit/` port** — client, models, event loop, store with the same
   coalescing/echo/cooldown rules; testable on a desktop build of the
   same C files where practical (ESP-IDF supports a Linux/host target for
   pure-logic components), mirroring the "libraries build off-device"
   rule the other two apps follow.
3. **`roonkit/` port** — SOOD, MOO framing, session, resolver; same
   host-testable split where the code has no ESP-IDF dependency.
4. **Provisioning** — SoftAP + captive portal, NVS settings, KEF host
   entry, manual Roon Core address.
5. **UI shell** — display/touch/encoder bring-up (spike 1's driver),
   home screen with the volume ring and speaker-native now-playing only
   (no Roon yet), input sub-menu, standby/offline states.
6. **Roon** — session wired to the UI, zone picker in the provisioning
   page, cover art fetch + decode, fallback resolver, swipe
   previous/next.
7. **Polish** — gesture tuning from spike 2's findings, long-press
   settings overlay, "Forget and re-pair", `docs/quirks.md` entries for
   anything the hardware did that the community sources didn't predict.

## 14. Risks and open decisions

Risks:

- No confirmed ST77916 `esp_lcd` driver upstream — mitigated by porting
  from an existing open firmware (§2.1, §12 spike 1).
- No physical click on the knob — every "confirm" action needs a touch
  gesture or dwell, which is a different interaction model than the
  remote/app/hotkey inputs the other two apps support; §7 is the first
  draft of that model and should be expected to change once it's tried
  on real hardware (spike 2).
- Community-sourced pin map/chip IDs (§2) are unverified here and the
  vendor wiki was unreachable from this session — verify against the
  page the owner linked before ordering or wiring anything.
- SOOD multicast reachability from an ESP32 Wi-Fi station is unverified
  on this network (spike 3); the manual-address fallback already exists
  in the design for this reason.
- Memory pressure between LVGL, Wi-Fi, WebSocket and JPEG decode on a
  chip with no TLS overhead but limited internal SRAM (§11).

Decisions for the owner (recommendations in bold):

1. Framework: **ESP-IDF + LVGL**, ESPHome/Arduino rejected (§3).
2. Previous/next gesture: **swipe across the cover art**, tap-target
   fallback if spike 2 says gestures are unreliable (§7.1).
3. Discovery of the KEF speaker during setup: **manual IP entry for v1**,
   mDNS confirm added later (§9).
4. Mute: **not in v1's UI** (§10); add once the home screen is validated.
5. Haptics: **not in v1** (§7.4); revisit as v1.1.
6. Battery: **not used** — wired desk device (§8).

## 15. Docs to update alongside

- `README.md`: add `firmware/kef-knob/` under "Where to start reading"
  once the project exists on disk (not yet — this is still a design).
- `docs/quirks.md`: any KEF/Roon behaviour this device's different
  network stack or timing surfaces that the desktop apps didn't hit.
- This file's "Spike results" section, filled in as §12 runs.

## References

Repo-internal (all **observed here**):

- `docs/api/endpoints.md`, `docs/api/paths/` — KEF HTTP API.
- `docs/superpowers/specs/2026-09-15-roon-zone-metadata-design.md` — Roon
  SOOD/MOO protocol, verified against Roon Core 2.71.
- `apps/macos/README.md`,
  `docs/superpowers/specs/2026-09-11-kef-now-menubar-design.md` — feature
  behaviour this device mirrors.
- `docs/superpowers/specs/2026-09-17-kef-now-windows-design.md` — the
  precedent for this doc's structure and for "port the protocol, don't
  share a cross-language core."

External, **community-documented** (read 2026-09-20, via GitHub search —
the vendor wiki page the owner linked was not reachable from this
session):

- `IngoDuesentrieb/esp32-s3-knob-hardware-explorer` — primary source for
  the §2 pin map and chip identifications.
- `nkinnan/Waveshare-ESP32-S3-Knob-Touch-LCD-1.8_and_Guition-K5-Knob-Series`
  — ESPHome config, cross-check for §2.
- `EmbeddedWizardGUI/ESP32-S3-Knob-Touch-LCD-1.8-EN` — confirms the
  360×360 round touch display figure.
- `teetotum-rs/firmware`, `joshuacant/BlueKnob` — reference firmware for
  display/touch/encoder driver approach (§2.1, §12).

## Spike results

Empty until the spikes in §12 run.
