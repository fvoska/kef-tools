# `kef:eqProfile/v2`

**Status:** rumored. From [pykefcontrol](https://github.com/N0ciple/pykefcontrol)
1.0.2, validated by its author on an LS50 Wireless II (firmware 4.1.192). Not yet tried on
the LSX II LT: run `kef-now-measure check` and paste what it prints below.

**Last verified:** never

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
| `subOutLPFreq` | 40 … 250 Hz; presets use values between the steps of 5 |
| `highPassMode`, `highPassModeFreq` | on/off; 50 … 120 Hz |
| `subwooferGain` | -10 … 10 dB |
| `subwooferPolarity` | `normal`, `inverted` |
| `subwooferCount` | 0, 1, 2 |
| `subwooferPreset` | `custom`, `other`, `kc62`, `kf92`, `kube8b`, `kube10b`, `kube12b`, `kube15mie`, `t2` |
| `isKW1`, `subEnableStereo` | on/off: KEF's wireless sub adapter; two subs, one per side |

Also there: `profileName`, `profileId`, `isExpertMode`, `audioPolarity`, `soundProfile`, `wallMounted`.

A preset is only a name to the speaker: KEF Connect writes the crossover and level that belong to it along with it. The numbers
per speaker are in `apps/omarchy/fvoska.kef-now/core/eq/sub-presets.js`.

KEF's LSX II manual gives smaller ranges than pykefcontrol: -6 to 0 dB for desk and wall mode, -2 to 2 dB for
treble.

## Writing

`POST /api/setData` with the whole value. The speaker answers before it applies it (about 70 ms on the
LS50 Wireless II), so read it again to be sure. pykefcontrol reports that recent firmware
refuses writes over plain HTTP (401) and wants signed requests over HTTPS; other
paths take plain HTTP writes on our 2.1.86.

`kef:dsp/editValue` (`/api/getRows`) lists the range of each control.

## Response shape

*(paste from `kef-now-measure check`)*
