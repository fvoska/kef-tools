# `settings:/kef/dedicatedEqProfiles/<input>`

**Status:** rumored. From [go-kef-w2](https://github.com/hilli/go-kef-w2) 0.6.1 (MIT), whose author tried it on an LS60. Not yet
tried on the LSX II LT: `kef-now check` lists the inputs with their profiles.

**Last verified:** never

## What it is

The KEF Connect profile of each input (`wifi`, `bluetooth`, `tv`, `optical`, `coaxial`, `analog`, `usb`: those the speaker has), in the
same form as [`kef:eqProfile/v2`](eq-profile.md), type `kefEqProfileV2`, with its `profileId` and `profileName`.

`GET /api/getRows?path=settings:/kef/dedicatedEqProfiles&roles=@all&from=0&to=100` gives them all: `{"rowsCount": n, "rows": [{"path":
"settings:/kef/dedicatedEqProfiles/tv", "value": {...}}]}`. One input can be written with `setData` on its own path, signed where the
firmware wants that ([Signed changes](../overview.md#signed-changes)).

## How it behaves *(claimed)*

- When an input is selected, its profile becomes the EQ that is on (`kef:eqProfile/v2`).
- When an input is left, the EQ that is on is saved in it, **and in every input with the same `profileId`**. Until then those rows are old.
- So the row of the selected input is not what is on, and writing it does nothing lasting. Write `kef:eqProfile/v2` for that one.
- Writing only `profileId` or `profileName` renames the EQ that is on. It does not load that profile.
- A KEF Connect profile that no input uses is not on the speaker. Where KEF Connect keeps those is not known.

## In KEF Now

Read by `core/effects/eq.js`, shown in the Profiles tab. "Same EQ on all inputs" writes them: `core/effects/eq-inputs.js`.
