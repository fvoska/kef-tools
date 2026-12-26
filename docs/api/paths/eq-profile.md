# `kef:eqProfile/v2`

**Status:** verified on the LSX II LT, reading and writing. Writes over plain HTTP are refused (401), signed ones are taken,
see [Writing](#writing). The format is from [pykefcontrol](https://github.com/N0ciple/pykefcontrol) 1.0.2,
validated by its author on an LS50 Wireless II (firmware 4.1.192).

**Last verified:** 2026-12-26, LSX II LT (`SP4077`), firmware 2.2.91 (`2.2.91.0xee64ab7`), with `kef-now check --write`

## What it is

The speaker's whole EQ in one value, type `kefEqProfileV2`. KEF Connect reads it, changes a field
and writes all of it back; the single `settings:/kef/dsp/*` values are mostly unused.
Older firmware has `kef:eqProfile` (type `kefEqProfile`) with the settings under
`dspInfo` and numbers as positions in fixed lists.

## Fields

| Field | Values |
|---|---|
| `deskMode`, `deskModeSetting` | on/off; -10 … 0 dB by 0.5 |
| `wallMode`, `wallModeSetting` | on/off; -10 … 0 dB by 0.5 |
| `trebleAmount` | -3 … 3 dB by 0.25 |
| `bassExtension` | `less`, `standard`, `extra` |
| `phaseCorrection` | on/off |
| `balance` | -30 … 30 |
| `subwooferOut` | on/off |
| `subOutLPFreq` | 40 … 250 Hz by 2.5 |
| `highPassMode`, `highPassModeFreq` | on/off; 50 … 120 Hz by 2.5 |
| `subwooferGain` | -10 … 10 dB |
| `subwooferPolarity` | `normal`, `inverted` |
| `subwooferCount` | 0, 1, 2 |
| `subwooferPreset` | `custom`, `other`, `kc62`, `kf92`, `kube8b`, `kube10b`, `kube12b`, `kube15mie`, `t2` |
| `isKW1`, `subEnableStereo` | on/off: KEF's wireless sub adapter; two subs, one per side |

Also there: `profileName`, `profileId`, `isExpertMode`, `isEqMode`, `audioPolarity`, `soundProfile`, `wallMounted`,
`dialogueMode`, `wirelessSub`. KEF Now sends them back as they are.

A preset is only a name to the speaker: KEF Connect writes the crossover and level that belong to it along with it. The numbers
per speaker are in `apps/omarchy/fvoska.kef-now/core/eq/sub-presets.js`.

The ranges are what the LSX II LT lists itself. KEF's LSX II manual gives smaller ones: -6 to 0 dB for desk and wall mode,
-2 to 2 dB for treble.

## Writing

`POST /api/setData` with the whole value. The speaker answers before it applies it (about 70 ms on the
LS50 Wireless II), so read it again to be sure.

**Observed** (firmware 2.2.91, 2026-12-26): over plain HTTP every write of this path gets HTTP 401,
`{"error": {"message": "Forbidden", "title": "Error", "name": "error"}}`, and changes nothing. Reading still works.
It has to be [signed](../overview.md#signed-changes). Signed, with -3.0 in place of -3 for the dB fields, the treble was
changed and reported 40 ms later, and no other field changed.

`kef:dsp/editValue` (`/api/getRows`) lists the range of each control. **Observed** (firmware 2.2.91, 2026-12-26):

| Control | From | To | Step |
|---|---|---|---|
| `balance` | -30 | 30 | 1 |
| `deskModeSetting`, `wallModeSetting` | -10 | 0 | 0.5 |
| `trebleAmount` | -3 | 3 | 0.25 |
| `highPassModeFreq` | 50 | 120 | 2.5 |
| `subOutLPFreq` | 40 | 250 | 2.5 |
| `subwooferGain` | -10 | 10 | 1 |
| `subwooferCount` | 0 | 2 | 1 |

## Response shape

**Observed** (firmware 2.2.91, 2026-12-26, one subwoofer set; `profileId` replaced):

```json
{"type": "kefEqProfileV2", "kefEqProfileV2": {
  "subOutLPFreq": 80, "audioPolarity": "normal", "wallMode": false, "subwooferCount": 1, "subwooferGain": 0,
  "wallMounted": false, "highPassMode": true, "isEqMode": false, "wallModeSetting": -3, "trebleAmount": 0,
  "balance": 0, "highPassModeFreq": 80, "subwooferPolarity": "normal", "phaseCorrection": true, "isExpertMode": true,
  "wirelessSub": "none", "profileName": "Expert", "dialogueMode": false, "deskMode": false,
  "profileId": "00000000-0000-0000-0000-000000000000", "subEnableStereo": false, "subwooferOut": true,
  "subwooferPreset": "custom", "soundProfile": "default", "deskModeSetting": -3, "isKW1": false, "bassExtension": "standard"}}
```
