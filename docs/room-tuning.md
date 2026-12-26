# Room tuning notes

How KEF Now measures a room and fits KEF's EQ to a target, and why. The method and most
of the pitfalls come from the research in the `rew-kef` repository (April 2026),
which planned a separate web app around Room EQ Wizard and has no code. What changed since is at
the end. Values that are still guesses are in
[`assumptions.json`](../apps/omarchy/fvoska.kef-now/assumptions.json); testing them is
in [`eq-test-guide.md`](eq-test-guide.md), and where it all stands in [`eq-handoff.md`](eq-handoff.md).

## The idea

KEF's EQ is a handful of coarse controls, so it cannot follow a room correction
curve. But there are few combinations, and what each control does *in this
room* can be measured. So: sweep neutral, sweep each setting on its own, add up the
effects to predict any combination, take the one nearest the target, and sweep that one to
see whether it is true.

## Choices

- **Measure the settings, do not model them.** KEF does not publish its
  filters. "Treble trim is a shelf" is a guess; the sweep is not.
- **The verify sweep is not optional.** Adding up effects assumes they are independent.
  Desk mode, wall mode and bass extension all work on the bass, the subwoofer sums with the
  speakers in the air, and the bass limiter can act at higher levels.
- **The best measured result wins,** not the best predicted one. That includes the EQ
  the user had.
- **Both speakers together for the bass, each alone for the treble** (parted around 300 Hz, `togetherBelowHz`). In the
  bass the speakers and the sub add up as waves, and music is mostly the same in both channels: some room resonances that one
  speaker excites are cancelled by the other, so sweeping them apart would correct what nobody hears. In the treble the same
  sweep from both cancels at the mic as soon as it is a little nearer to one of them (5 cm: from about 3.4 kHz), which moves with
  every centimetre and which music does not do. There each side is swept alone and their power is added.
- **One sweep per setting,** with both speakers: KEF's EQ is the same for the two, so whatever cancels does so in the
  neutral sweep too, and the difference is the setting's.
- **Power, not dB.** The mean of dB values treats a deep dip in one channel as if half the sound were gone.
- **Do not smooth before fitting.** The curves are smoothed for the eye only.
- **Dips are capped.** A dip is mostly the room cancelling the speaker. EQ pushes more
  power into it and gains nothing, so it must not steer the fit. Moving the speaker or the seat helps.
- **The level is free.** Only the shape counts, else the fit would "correct" loudness.

## Pitfalls

- **The mic's two files.** The UMIK-1 has one for pointing at the speaker (0°) and one for pointing
  at the ceiling (`_90deg`). The owner's differ by 6 dB at 20 kHz. The wrong one
  looks like a treble problem of the room.
- **48 kHz only.** The UMIK-1 does no other rate.
- **Window length.** A window of T seconds shows nothing finer than 1/T Hz. 500 ms
  resolves 2 Hz, enough for bass modes; 50 ms would blur them.
- **Sweep level.** Too quiet drowns in the background, too loud wakes the limiter and the
  neighbours. The level is worked out from a first quiet sweep.
- **The sweep gets louder first, then the speaker.** The level check raises the sweep (digitally) to -12 dB; only when that is still less than
  30 dB over the background is the speaker turned up. So the measurement stays as near as possible to the volume the user listens at.
- **The volume is part of the measurement.** Changing it between two sweeps looks like an
  EQ effect, so a run stops when it changes.
- **Firmware updates** can change the speaker's undocumented API without notice.
  `kef-now-measure check` is the first thing to run after one.
- **The EQ may be kept per input** on newer firmware. Calibrate on the input you listen to.

## The subwoofer

The speakers and the sub meet in the air as waves. Around the crossover both play, and whether they help or
cancel each other depends on their phase, which depends on where they stand. So the effect of
"+3 dB on the sub" is not a fixed curve, and guessing crossovers by ear is hard.

Three sweeps at one crossover are enough, with loudness alone and no timing: with the speakers M and the sub S,
normal gives |M+S|², inverted |M−S|², and the sub louder by g |M+gS|². Half the sum of the first two is
|M|²+|S|², half their difference is the part they share, and the third tells |M|² from |S|². Then
the response for any sub level and either polarity can be worked out. Each crossover has filters of its own, so
each one needs its three sweeps.

On a sub that is not KEF's, its own knobs come first: low-pass at the highest frequency or off (else two crossovers
work on top of each other), polarity normal, volume in the middle. KEF Now then uses KEF's
level (−10 … 10 dB) and says how far to turn the sub's knob when that does not reach.

## Linux

ALSA is the driver, PipeWire the sound server on top of it that every app uses, also on Omarchy (`wpctl status`).
Sweeping through PipeWire keeps other apps working, and is flat within 0.2 dB
(`tests/measure-loopback.sh`). What to know:

- New outputs often start at 40% volume, which is 24 dB down. KEF Now copes, but 100% leaves more room.
- EasyEffects takes every stream it can, also one that names its output, and properties such as `node.dont-move` do not stop
  it (tried with 7.1.6). So a sweep starts unconnected (`--target 0`) and is linked to the speaker's ports by
  `kef-now-measure` itself, which then checks the links. Your *music* still goes through EasyEffects: turn it off for the KEF,
  or its EQ comes on top of the calibrated one. KEF Now follows the sound back from the speaker's output, so it also names
  filters it has never heard of.
- An output sleeps after some seconds, so every sweep starts with a moment of near silence.
- The KEF can be there twice, by cable and over AirPlay. Only the first is picked by itself.

## Later

- **Several listening positions.** Measure in each, then choose: the best result at the main
  seat, or the most even one across all. A measurement is already stored as a list of
  positions, and the fit (`core/tune/fit.js`) takes that list with a weight per position:
  all the weight on the main seat, or the same for each. What is missing is the flow for
  moving the mic, and the choice in the window.
- **More subwoofer crossovers** around the best one, and two subs set apart.
- **macOS.** The core has no QML in it and runs in any JavaScript engine; the helper needs
  another way to play and record than PipeWire.

## What changed from the rew-kef plan

| Plan | Now | Why |
|---|---|---|
| A Python web app | A window of KEF Now | One app for the speaker |
| REW sweeps and handles the mic file | KEF Now does both | Nothing else to run; REW needs its paid Pro upgrade for sweeps started through its API (its help, read 2026-12-26) |
| EQ protocol to be ported from kefctl (Perl) | From pykefcontrol 1.0.2 | It documents the whole EQ block since |
| Sub: compare speakers alone, sub alone, both; find the phase null by hand | Three sweeps per crossover, the rest worked out | Runs unattended, and needs no way to mute one of them |
| A wizard with checkpoints | One button, unattended | Asked for on 2026-12-26 |
| PEQ export for the rest | Left out | Not asked for |
| Two sweep levels for the bass, to catch the limiter | Left out | Start simple; compare two calibrations at different volumes first |
