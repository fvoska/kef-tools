# Idea: OS volume slider drives the KEF master volume (macOS + Windows)

Status: **idea, not started**. Written 2026-09-10 after a desk-research
spike. Nothing below has been exercised against the speaker yet; every
claim is tagged **claimed** (community source) or **to verify**.

**Partly answered since (2026-09-16).** KEF Now now has optional volume
hotkeys: a Carbon chord and an event tap that swallows the keyboard's
volume keys, both writing `player:volume` (see
`apps/macos/README.md`, "Volume hotkeys"). That is the macOS version of
the no-driver fallback listed as Windows option 3 below — the keys
control the master volume, but the OS slider still does not follow, and
a change from the remote does not move it either. The virtual-device
design below is what would close that gap; it is untouched.

## The problem

Goal: use the LSX II LT over USB for audio, but make the OS volume
slider and volume keys change the **speaker's master volume** (the one
the IR remote and KEF Connect change), and keep the slider in sync when
the volume is changed by the remote or the app.

Why it does not work out of the box (**claimed**):

- The LSX II family exposes a standard USB Audio Class volume control,
  so the macOS/Windows slider already "works" over USB. But that control
  is the **USB input gain stage**. The remote and app change a separate
  **master volume**. Two stages, no link.
  Sources: [Chris Coyier, LSX II review comments](https://chriscoyier.net/2022/07/29/kef-lsx-ii/),
  [LSX II USB gain on Linux](https://www.speich.net/articles/en/2023/12/01/kef-lsx-ii-usb-audio-iec958-not-loud-enough/).
- No USB vendor command for master volume is known. The local HTTP API
  is the control path: `player:volume` (0–100), mute at
  `settings:/mediaPlayer/mute`, and a push channel
  (`POST /api/event/modifyQueue` to subscribe, then long-poll
  `GET /api/event/pollQueue?queueId=<uuid>&timeout=10`). Recent firmware
  serves the API on HTTPS :4430 with a self-signed cert; older firmware
  on HTTP :80.
  Sources: [KefBar PROTOCOL.md](https://github.com/alexjuillardoff/KefBar/blob/main/docs/PROTOCOL.md),
  [pykefcontrol](https://github.com/N0ciple/pykefcontrol),
  [keflar](https://github.com/sbstjn/keflar).

Feasibility verdict: **yes on both platforms.** macOS needs no kernel
code. Windows needs a signed kernel-mode driver, which is the main cost.

## Target architecture (same shape on both OSes)

```
apps -> OS mixer -> [virtual output "KEF LSX II (master)"] -> passthrough, no gain -> KEF USB device (UAC gain pinned at 100%)
                            ^ volume / mute property
                            |
                    [bridge app or service] -- setData player:volume, mute --> speaker
                            ^
                            +--- pollQueue events (remote, app) -> set virtual device volume -> OS slider follows
```

Bridge rules:

- Slider 0.0–1.0 maps to KEF 0..`settings:/kef/host/maximumVolume`
  (default 100). Mute maps to `settings:/mediaPlayer/mute`, not to
  volume 0.
- Echo suppression: remember the last value written in each direction
  and ignore the matching event. Without this, remote -> slider ->
  network -> event loops forever.
- Coalesce key-repeat writes (last value wins, about 50 ms).
- On start and whenever the KEF USB device (re)appears, set its own UAC
  volume to 1.0 and keep it there with a property listener.
- Reconnect logic for the long-poll queue (queue ids expire, speaker
  reboots, Wi-Fi drops).

### macOS (recommended first target, user space only)

- Fork [briankendall/proxy-audio-device](https://github.com/briankendall/proxy-audio-device)
  (Unlicense). It is a HAL `AudioServerPlugIn` installed in
  `/Library/Audio/Plug-Ins/HAL/`, restarted with `sudo killall coreaudiod`.
  It already creates a virtual output that proxies into any real output
  device and exposes L/R volume and mute controls.
- Change: in `ProxyAudioDevice::outputDeviceIOProc`
  (ProxyAudioDevice.cpp, around line 5327) stop multiplying samples by
  `gVolume_Output_*_Value` and `gMute_Output_Mute`. Keep the controls;
  they become pure state. Consider one master volume control instead of
  L/R.
- Companion menu-bar app (Swift): `AudioObjectAddPropertyListener` on
  the virtual device's volume and mute -> `setData`; `pollQueue` events
  -> `AudioObjectSetPropertyData` on the virtual device, and the OS
  slider follows on its own. Bonjour discovery, like KefBar.
- Cost: ad-hoc signing is enough for personal use; distribution needs an
  Apple Developer ID plus notarization. The proxy buffer adds about
  10 ms latency (512 frames), fine for music and video.

### Windows (needs a kernel-mode driver)

Windows skips its software volume APO only when the driver exposes a
`KSNODETYPE_VOLUME` node. No user-space path can present a slider that
does not attenuate the stream.
Source: [Software Volume Control Support](https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/software-volume-control-support).

Options, in order of preference:

1. **Virtual audio driver** from Microsoft's
   [SysVAD](https://github.com/microsoft/Windows-driver-samples/blob/main/audio/sysvad/README.md)
   or ACX samples: expose volume/mute nodes, do not scale samples, loop
   render -> capture. A user-space service captures from it, renders to
   the KEF endpoint (WASAPI, KEF endpoint volume pinned at 100%), reads
   the virtual endpoint volume via `IAudioEndpointVolume` and its
   callback -> network, and writes it back on `pollQueue` events.
2. **KS filter driver** on the KEF USB audio endpoint that intercepts
   `KSPROPERTY_AUDIO_VOLUMELEVEL` get/set, never forwards it to the
   device, hands the value to a service, and raises
   `KSEVENT_CONTROL_CHANGE` on remote changes. No audio re-routing, less
   latency, less documented. [hughes/GGWP](https://github.com/hughes/GGWP)
   is a reference for reshaping volume nodes with a filter driver.
3. **No-driver fallback**: pin the KEF endpoint at 100%, low-level
   keyboard hook on `VK_VOLUME_*`, network writes, custom on-screen
   display. Keys work, the taskbar slider does not sync. Interim only.

Signing: personal use -> `bcdedit /set testsigning on` with a
self-signed cert (desktop watermark), or Secure Boot off. Distribution
-> EV code-signing certificate plus Microsoft Hardware Dev Center
attestation signing (yearly cost, usually needs a registered
organisation).

## Spike to run before building (about one hour)

All steps are observations. Record each result in `docs/` as
**observed**, per the repo convention. Existing tools: `tools/probe.py`,
`tools/watch.py` (need `KEF_IP` in `.env`).

1. **USB descriptor**: `system_profiler SPUSBDataType` and
   `ioreg -p IOUSB -l -w0` for the KEF. Note the UAC version and the
   interfaces. A HID or vendor-specific interface would be a possible
   USB control path worth probing before committing to network control.
2. **Two-stage check**: run `python tools/watch.py player:volume`, then
   move the macOS slider with the KEF as output. Expected:
   `player:volume` does not change. Then press the IR remote. Expected:
   `player:volume` changes, the macOS slider does not.
3. **Does macOS get a hardware volume control for the KEF?** Is the
   slider enabled in Sound settings and Audio MIDI Setup? If it is
   greyed out, the UAC control is absent; the proxy design still holds.
4. **API transport on LT firmware**:
   `curl -k "https://<ip>:4430/api/getData?path=player:volume&roles=value"`
   vs `http://<ip>/api/...`. Confirm `POST /api/setData` with JSON body
   `{"path":"player:volume","roles":"value","value":{"type":"i32_","i32_":40}}`
   while the USB source is active. This also resolves the open
   `setData` body question in `docs/api/overview.md`.
5. **Event channel**: `modifyQueue` subscribe to `player:volume` and
   `settings:/mediaPlayer/mute`; `pollQueue` while pressing the remote.
   Measure latency; note whether our own writes echo back as events.
6. **Mute paths**: does `settings:/mediaPlayer/mute` exist on LT; does
   `player:mute` exist.
7. **Windows (if a PC is available)**: small check of
   `IAudioEndpointVolume::QueryHardwareSupport` on the KEF endpoint.
   Optionally install VB-Cable and check whether it reports hardware
   volume without attenuating; that would remove the driver cost.

## Decision after the spike

- Steps 2, 4, 5 confirmed -> build the macOS proxy driver fork plus the
  Swift bridge app as its own sub-project with its own spec. Windows
  follows as a separate project, option 1 unless step 7 finds a usable
  signed virtual driver.
- Step 1 finds a vendor or HID interface -> probe it first.
- Step 4 fails on LT -> the idea is blocked; document and stop.

## Acceptance checks for the finished apps

- Slider or keys move -> `watch.py player:volume` shows the same value
  within about 100 ms; the KEF USB device's own volume stays at 1.0.
- IR remote press -> OS slider moves within about 1 s; no network write
  echoes back.
- Mute key <-> `settings:/mediaPlayer/mute`.
- Speaker reboot or app restart -> sync recovers without manual steps.
