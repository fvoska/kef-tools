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
| `player:volume`                               | RW  | Volume 0–100                     | rumored  | pkc, ha    | [link](paths/player-volume.md) |
| `player:mute`                                 | RW  | Mute toggle                      | rumored  | pkc        | — |
| `player:source`                               | RW  | Active source                    | rumored  | pkc        | — |
| `player:player/data`                          | R   | Full player record               | rumored  | pkc        | — |
| `player:player/data/playTime`                 | R   | Playback position                | rumored  | ha         | — |
| `player:player/control`                       | W   | Transport commands               | rumored  | pkc        | — |
| `settings:/deviceName`                        | RW  | Speaker name                     | rumored  | pkc        | — |
| `settings:/kef/host/speakerStatus`            | R   | Firmware / status                | rumored  | ha         | — |
| `settings:/kef/host/maximumVolume`            | RW  | Volume cap                       | rumored  | ha         | — |
| `settings:/kef/host/standbyTime`              | RW  | Auto-standby timer               | rumored  | pkc        | — |
| `settings:/kef/host/modelName`                | R   | Model identifier                 | rumored  | pkc        | — |
| `settings:/kef/host/serialNumber`             | R   | Serial number                    | rumored  | pkc        | — |
| `settings:/kef/play/physical/source`          | R   | Physical input state             | rumored  | ha         | — |
| `settings:/kef/play/physical/inputSource`     | R?  | Synonym? — verify                | rumored  | pkc        | — |
| `settings:/version`                           | R   | Firmware version (alt path)      | rumored  | kefctl     | — |
| `settings:/system/memory/availableMemory`     | R   | Diagnostic                       | rumored  | kefctl     | — |
| `kef:speaker/regulationProfile`               | R   | Region                           | rumored  | homeseer   | — |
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
| `network:netInterface/macAddress`             | R   | MAC                              | rumored  | pkc        | — |

## Cross-referenced sources

- `pkc` — [pykefcontrol](https://github.com/N0ciple/pykefcontrol)
- `aio` — [aiokef](https://github.com/basnijholt/aiokef)
- `kef` — [kefctl (Perl)](https://github.com/kraih/kefctl)
- `ha` — [Home Assistant forum](https://community.home-assistant.io/t/kef-lsx-ii-lt-using-restful-api/955766)
- `homeseer` — [HomeSeer LSX II thread](https://forums.homeseer.com/forum/hs4-products/hs4-plugins/lighting-primary-technology-plug-ins-aa/mcsmqtt-michael-mcsharry-aa/1693852-kef-lsx-ii-speakers-or-ls50-mk-ii-or-ls60-they-all-use-the-same-protocol)
