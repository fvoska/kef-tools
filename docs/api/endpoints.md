# Endpoints Index

> The authoritative list of API paths we've encountered. Update this
> after every `batch_probe.py` run or mitmproxy capture session. The
> source of truth for *behaviour* is the per-path card in
> `docs/api/paths/`; this table is just an index.

## Status legend

- **verified** — observed working against the LSX II LT (firmware noted
  in the per-path card)
- **rumored** — appears in a community source but not yet exercised
  against this speaker
- **broken** — observed 404 / 400 / malformed against this firmware
- **deprecated** — used to work but later firmware removed it

## Index

| Path                                          | RW  | Purpose                          | Status   | Source     | Card |
| --------------------------------------------- | --- | -------------------------------- | -------- | ---------- | ---- |
| `player:volume`                               | RW  | Volume 0–maximumVolume           | verified | pkc, ha    | [link](paths/player-volume.md) |
| `player:mute`                                 | —   | Does not exist                   | broken   | pkc        | — |
| `player:source`                               | —   | Does not exist                   | broken   | pkc        | — |
| `player:player/data`                          | R   | Now playing record               | verified | pkc        | [link](paths/player-player-data.md) |
| `player:player/data/playTime`                 | R   | Playback position (ms)           | verified | ha         | — |
| `player:player/control`                       | W   | Transport (role `activate`). AirPlay: only `stop`; see quirks | verified | pkc        | [link](paths/player-player-control.md) |
| `settings:/mediaPlayer/mute`                  | RW  | Mute (bool envelope)             | verified | pkc        | — |
| `settings:/mediaPlayer/playMode`              | R   | Player play mode                 | verified | probe      | — |
| `settings:/deviceName`                        | R   | Speaker name                     | verified | pkc        | — |
| `settings:/kef/host/speakerStatus`            | R   | powerOn / standby                | verified | ha         | — |
| `settings:/kef/host/maximumVolume`            | R   | Volume cap                       | verified | ha         | — |
| `settings:/kef/host/volumeStep`               | R   | Remote step size (i16_)          | verified | pkc        | — |
| `settings:/kef/host/volumeLimit`              | R   | Volume limit enabled (bool)      | verified | pkc        | — |
| `settings:/kef/host/wakeUpSource`             | R   | Wake-up source                   | verified | probe      | — |
| `settings:/kef/host/standbyTime`              | —   | Does not exist                   | broken   | pkc        | — |
| `settings:/kef/host/disableAppVolume`         | —   | Does not exist                   | broken   | probe      | — |
| `settings:/kef/host/physicalSource`           | —   | Does not exist                   | broken   | probe      | — |
| `settings:/kef/host/lastSource`               | —   | Does not exist                   | broken   | probe      | — |
| `settings:/kef/host/modelName`                | R   | Model identifier (SP4077)        | verified | pkc        | — |
| `settings:/kef/host/serialNumber`             | R   | Serial number                    | rumored  | pkc        | — |
| `settings:/kef/play/physicalSource`           | RW  | Active input: `wifi`, `bluetooth`, `tv`, `optical`, `usb` seen; `standby` to power off. Writing an input while in standby wakes the speaker (status `powerOn` within ~6 s, 2026-09-15) | verified | pkc, probe | — |
| `settings:/kef/play/physical/source`          | —   | Does not exist                   | broken   | ha         | — |
| `settings:/kef/play/physical/inputSource`     | —   | Does not exist                   | broken   | pkc        | — |
| `kef:play/physicalSource`                     | —   | Does not exist                   | broken   | probe      | — |
| `kef:physicalSource`                          | —   | Does not exist                   | broken   | probe      | — |
| `settings:/mediaPlayer/source`                | —   | Does not exist                   | broken   | probe      | — |
| `player:player/data/playId`                   | —   | Does not exist                   | broken   | probe      | — |
| `settings:/version`                           | R   | Firmware version                 | verified | kefctl     | — |
| `settings:/releasetext`                       | R   | Firmware release string          | verified | probe      | — |
| `settings:/system/memory/availableMemory`     | R   | Diagnostic                       | rumored  | kefctl     | — |
| `kef:speedTest/status`                        | R   | Speed test status                | verified | probe      | — |
| `kef:speaker/regulationProfile`               | R   | Region                           | rumored  | homeseer   | — |
| `kef:eqProfile/v2`                            | RW  | The whole EQ in one value; writes [signed](overview.md#signed-changes) | verified | pkc 1.0.2  | [link](paths/eq-profile.md) |
| `settings:/kef/dedicatedEqProfiles`           | RW  | The KEF Connect profile of each input (`getRows`); writes signed | verified | go-kef-w2 0.6.1 | [link](paths/eq-inputs.md) |
| `kef:eqProfile`                               | RW  | The same, older format           | rumored  | pkc 1.0.2  | [link](paths/eq-profile.md) |
| `kef:dsp/editValue`                           | R   | Range of each EQ control (`getRows`) | rumored | pkc 1.0.2 | [link](paths/eq-profile.md) |
| `kef:dsp/speakerMode`                         | RW  | Single / pair                    | rumored  | homeseer   | — |
| `kef:dsp/desk/desk`                           | RW  | Desk mode toggle                 | rumored  | homeseer   | — |
| `kef:dsp/desk/deskLevel`                      | RW  | Desk attenuation                 | rumored  | homeseer   | — |
| `kef:dsp/wall/wall`                           | RW  | Wall mode toggle                 | rumored  | homeseer   | — |
| `kef:dsp/wall/wallLevel`                      | RW  | Wall attenuation                 | rumored  | homeseer   | — |
| `kef:dsp/treble/treble`                       | RW  | Treble trim                      | rumored  | homeseer   | — |
| `kef:dsp/bass/bass`                           | RW  | Bass trim                        | rumored  | homeseer   | — |
| `kef:dsp/phaseCorrection`                     | RW  | Phase correction                 | rumored  | homeseer   | — |
| `kef:dsp/lfeMode`                             | RW  | LFE routing                      | rumored  | homeseer   | — |
| `kef:dsp/hpMode`                              | RW  | High-pass mode                   | rumored  | homeseer   | — |
| `kef:dsp/subOutLevel`                         | RW  | Sub output level                 | rumored  | homeseer   | — |
| `network:info`                                | R   | Network status: wired/wireless state, IPs | verified | pkc, probe | [link](paths/network-info.md) |
| `network:netInterface/macAddress`             | —   | Does not exist (MACs are in `network:info`) | broken | pkc, probe | — |

## Cross-referenced sources

- `pkc` — [pykefcontrol](https://github.com/N0ciple/pykefcontrol)
- `aio` — [aiokef](https://github.com/basnijholt/aiokef)
- `kef` — [kefctl (Perl)](https://github.com/kraih/kefctl)
- `ha` — [Home Assistant forum](https://community.home-assistant.io/t/kef-lsx-ii-lt-using-restful-api/955766)
- `homeseer` — [HomeSeer LSX II thread](https://forums.homeseer.com/forum/hs4-products/hs4-plugins/lighting-primary-technology-plug-ins-aa/mcsmqtt-michael-mcsharry-aa/1693852-kef-lsx-ii-speakers-or-ls50-mk-ii-or-ls60-they-all-use-the-same-protocol)
- `probe` — found by probing this speaker directly (see docs/capture/findings.md)
