# Testing the EQ window and calibration on the real speaker

The EQ window was built without the speaker or the mic. Everything that could
not be checked is listed in
[`assumptions.json`](../apps/omarchy/fvoska.kef-now/assumptions.json): what it
is, why it is a guess, and how to tell. These steps check them in an order
where a wrong guess costs the least. Stop at the first step that fails: the
later ones build on it.

## Changing an assumption

Put it in `~/.config/kef-now/assumptions.json`. It applies at once, with no
build and no restart:

```json
{ "eqSettleMs": 2000, "testLevels": { "desk": [0, -5, -10] } }
```

A name or value that does not fit is ignored; KEF Now's log and `check` say so.
When a value has proved itself, move it into the plugin's `assumptions.json` (then
`make omarchy-bundle`).

## 0. Install

```bash
sudo pacman -S --needed python-numpy
make omarchy-install
omarchy restart shell
```

Connect the UMIK-1 to the PC. Set the PC's volume for the KEF output to 100% (over
USB that is the speaker's input gain) and the speaker to a normal listening volume. Turn
EasyEffects off for the KEF if you use it.

For the PreSonus Sub8 (or any sub that is not KEF's): on the sub itself, turn the low-pass to its highest
frequency, leave polarity normal and the volume in the middle.

## 1. Read only

```bash
kef-now check
```

Changes nothing and makes no sound. It must find the speaker's EQ, the mic and the
output. If a name does not match, it prints every name there is. Compare the
printed EQ and ranges with KEF Connect (Expert mode).

## 2. One small EQ change

```bash
kef-now check --write
```

Moves the treble by a step and back. If the speaker refuses, it tries the other ways
of sending it, and prints the line to put in the override file.

## 3. The EQ window

Click the speaker icon, then press E. (Every step also works in a terminal: `kef-now help`.) If EasyEffects or another filter
sits between your music and the speaker, a warning shows at the top.

| Do | Expect |
|---|---|
| Move the treble slider | You hear it, and KEF Connect shows it |
| Change something in KEF Connect | The window follows within 3 seconds |
| Switch every switch and choice once | Each one matches KEF Connect |
| Set Number of subwoofers to One | The sub's controls appear, and KEF Connect shows a sub |
| Choose a KEF sub as Subwoofer, then Own settings | The crossover and level change to what KEF Connect sets for that sub; with your own sub, keep Own settings |
| In a terminal: `kef-now eq treble 1` | The open window follows at once |
| Undo changes | Everything is as when the window opened |
| Browse, for the mic file | A file dialog. If there is no Browse button, Qt's dialogs are missing (`sudo pacman -S qt6-declarative`); typing the path works |

## 4. A minute of sweeps

Put the mic at your ear position. Use the file that fits how it stands: the
`_90deg` one when it points at the ceiling, the other when it points at the speakers.

```bash
kef-now check --write --sound --cal ~/Downloads/7154737_90deg.txt
```

Quiet at first, left speaker only. It checks that the sweep is heard, that two sweeps
agree, that an EQ change has settled when the sweep starts, that treble +3 dB really
measures about +3 dB, and that desk and wall mode at 0 dB are the same as off.
Your EQ comes back at the end, also after Ctrl+C.

## 5. Compare with REW, once

In the window: pick the mic file, then **Measure once**. Measure the same place with REW, with the
same file. **Copy as text** gives the curves for a spreadsheet. The shapes should
agree within a dB or so from 40 Hz to 15 kHz; the level does not matter.

- Off only above 5 kHz, growing: the wrong one of the two mic files, or
  `calibrationSign`.
- Off only in the bass: `windowMs`.

## 6. Calibrate

Press **Calibrate** and stay until the countdown. Leave, and come back at the
notification (about 5 minutes, 7 with the sub). Or stay very quiet and watch: the curve grows with each
sweep.

First without the sub ("Calibrate the subwoofer too" off), then with it.

- "Distance to the target" should be smaller than before.
- "The prediction was … dB off" tells how well the model works here. Over 2 dB:
  add levels in `testLevels`.
- **Each setting** shows what KEF's settings do in your room (solid) over what they typically do (dashed). If the
  dashed ones are far off, the numbers in `typicalEffects` can be corrected with yours.
- With the sub: the log has every crossover with its best level, polarity and error. If the best crossover is the first or last
  one in frequency, add one beyond it in `subCrossovers`.
- If it asks you to turn the sub's knob, does the number of dB fit? A second run tells.
- Do it twice without touching anything. The two results should be nearly the same.
- Try **Stop** halfway: your EQ must come back within a few seconds.
- Try `omarchy restart shell` halfway: your EQ must come back once the shell is up.

## What to send when something is wrong

- What `check` printed.
- KEF Now's log (`kef-now log copy`, or Settings → Log → Copy): every EQ change, and every sweep with its level and noise.
- **Copy as text** from the EQ window, or `kef-now curves > room.tsv`.
- The recordings in `~/.local/state/kef-now/sweeps`. They can be analysed again with
  other assumptions, without sweeping:
  `kef-now-measure analyze ~/.local/state/kef-now/sweeps/*.wav`
