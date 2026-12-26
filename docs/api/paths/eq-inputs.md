# `settings:/kef/dedicatedEqProfiles/<input>`

**Status:** verified on an LSX II LT. First known from [go-kef-w2](https://github.com/hilli/go-kef-w2) 0.6.1 (MIT), whose author tried it on an LS60.

**Last verified:** 2026-12-26, LSX II LT (`SP4077`), firmware 2.2.91

## What it is

The KEF Connect profile of each input (`wifi`, `bluetooth`, `tv`, `optical`, `coaxial`, `analog`, `usb`: those the speaker has), in the
same form as [`kef:eqProfile/v2`](eq-profile.md), type `kefEqProfileV2`, with its `profileId` and `profileName`.

`GET /api/getRows?path=settings:/kef/dedicatedEqProfiles&roles=@all&from=0&to=100` gives them all: `{"rowsCount": n, "rows": [{"path":
"settings:/kef/dedicatedEqProfiles/tv", "value": {...}}]}`. One input can be written with `setData` on its own path, signed where the
firmware wants that ([Signed changes](../overview.md#signed-changes)).

## What an LSX II LT did (2026-12-26)

- It lists seven inputs: `analog`, `bluetooth`, `coaxial`, `optical`, `tv`, `usb`, `wifi`. Each row has `title`, `modifiable`, `defaultValue` and `value` too;
  those that were written once also have a `timestamp`.
- An input can have an empty `profileId` and `profileName`. Four had, with three different EQs (`analog` and `coaxial` KEF's defaults, `bluetooth` and `tv` their
  own): so an empty name is not one profile that they share. Their rows can lack fields that the others have (`wallMounted`, `isEqMode`, `wirelessSub`, `soundProfile`).
- After writing the six other rows, `getRows` gave the new values. `optical`, `bluetooth` and `tv` were then selected, and each had the new EQ in
  `kef:eqProfile/v2` at once.

- KEF Connect's profiles that no input uses were not on the speaker. All containers that `getRows` lists from `settings:/` and `ui:` were searched (2026-12-26). Besides
  these rows there are only the EQ that is on (`settings:/kef/dsp/v2/*`) and `settings:/kef/host/remote/favouriteEqProfile1` and `2`, for the remote's
  buttons: both had KEF's defaults and no name.

## How it behaves *(claimed by go-kef-w2; only what is above was seen here)*

- When an input is selected, its profile becomes the EQ that is on (`kef:eqProfile/v2`).
- When an input is left, the EQ that is on is saved in it, **and in every input with the same `profileId`**. Until then those rows are old.
- So the row of the selected input is not what is on, and writing it does nothing lasting. Write `kef:eqProfile/v2` for that one.
- Writing only `profileId` or `profileName` renames the EQ that is on. It does not load that profile.
- A KEF Connect profile that no input uses is not on the speaker. Where KEF Connect keeps those is not known.

## In KEF Now

Read by `core/effects/eq.js`, shown in the Profiles tab. "Same EQ on all inputs" writes them: `core/effects/eq-inputs.js`.
