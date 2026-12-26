# Testing the EQ window and calibration on the real speaker

The EQ window was built without the speaker or the mic. Everything that could
not be checked is listed in
[`assumptions.json`](../apps/omarchy/fvoska.kef-now/assumptions.json): what it
is, why it is a guess, and how to tell. These steps check them in an order
where a wrong guess costs the least. Stop at the first step that fails: the
later ones build on it. [Fixing what turns up](#fixing-what-turns-up) is at the end.

## Before you start

Keep a copy of your EQ, twice: in KEF Now, and in a file that does not depend on it.

```bash
kef-now eq --json > ~/kef-eq-before.json
kef-now profile save "Before testing"
```

If the speaker is ever left on a strange setting: `kef-now calibrate stop`, then `kef-now profile apply "Before testing"`, or set it in KEF Connect from the
file. (If `kef-now eq` does not work at all yet, take screenshots of KEF Connect's Expert mode.)

Start with the speaker at a low volume. A sweep goes from deep bass to high treble; if it is ever unpleasant, press Stop or Ctrl+C.

## Changing an assumption

Put it in `~/.config/kef-now/assumptions.json`. It applies at once, with no
build and no restart:

```json
{ "eqSettleMs": 2000, "testLevels": { "desk": [0, -5, -10] } }
```

A name or value that does not fit is ignored; KEF Now's log and `check` say so.
When a value has proved itself, move it into the plugin's `assumptions.json`; see [Keeping what you
learned](#4-keep-what-you-learned).

## 0. Install

```bash
git fetch origin && git switch claude/busy-euler-3sp2hy
sudo pacman -S --needed python-numpy
make omarchy-install       # links this checkout into the shell: also when KEF Now was installed before
omarchy restart shell
hyprctl reload             # the EQ window floats
```

Connect the UMIK-1 to the PC. Set the PC's volume for the KEF output to 100% (over
USB that is the speaker's input gain) and the speaker to a normal listening volume. (Calibration turns the speaker up by itself if that is too
quiet for the sweeps, and back afterwards; `check` does not.) Turn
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

Newer firmware (2.2.91) takes only signed changes. KEF Now then names itself to the speaker, as KEF Connect does, and signs them; it says so.
The name is KEF Connect's own (`signUser`), so the speaker most likely knows it already.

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
| Profiles tab | KEF Connect's profiles that an input uses are listed, with those inputs. Without that list, `check` says why |
| "Same EQ on all inputs" on, change the treble, wait 5 seconds, select another input | It has the same EQ, in KEF Connect too. What it had before is in Profiles |
| The same, but select the other input right after the change | The same |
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

With EasyEffects running, check once that a sweep goes around it. During `kef-now measure`, in another terminal:

```bash
pw-link -l | grep -A1 '^kef-now-sweep'      # the KEF output, not easyeffects_sink
```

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

The volume: leave "Set the volume automatically" on. While it checks the level, the window shows the speaker's volume. It should only
rise when the sweeps are too quiet, and be back where it was at the end. To choose it yourself, turn the switch off and move the slider, or
`kef-now calibrate-volume 40` (`auto` to go back).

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
- Try **Stop** halfway: your EQ and volume must come back within a few seconds.
- Try `omarchy restart shell` halfway: your EQ must come back once the shell is up.

# Fixing what turns up

For working on the code on the PC that has the speaker, by hand or with Claude Code. The point of the order below: a real finding
becomes a test first, so the fix stays fixed when the speaker is not there.

## 1. Catch it

| What | How |
|---|---|
| Everything KEF Now did: the speaker's raw EQ, each change and its answer, each sweep with level and noise | `kef-now log copy`, or `~/.local/state/kef-now/kef-now.log` |
| What `check` says | `kef-now check --write 2>&1 \| tee ~/kef-check.txt` |
| All curves | `kef-now curves > ~/room.tsv` |
| The recordings (the newest 80), to analyse again without sweeping | `~/.local/state/kef-now/sweeps`, `kef-now-measure analyze FILE.wav [--cal FILE]` |
| The sound system at that moment | `pw-dump > ~/pw.json`, `pw-link -l`, `wpctl status` |
| The speaker's own answers | `python tools/probe.py kef:eqProfile/v2` (needs `KEF_IP` in `.env`) |
| Errors in the windows | `journalctl --user -u omarchy-shell -n 100`, or the shell's own log. KEF Now's log does not have QML errors |
| What the plugin answers a command | `omarchy-shell kef-now cli '["eq"]'` |

## 2. Find the place

Try the override file first: most of these are one value. The names are explained in `assumptions.json`. Paths are under `apps/omarchy/fvoska.kef-now/`.

| What you see | Value to try | Code |
|---|---|---|
| "This speaker did not give an EQ KEF Now knows" | `eqPathV2`, `eqPathV1` | `core/eq/profile.js` `decode`. Find the real path with [`capture/capture-workflow.md`](capture/capture-workflow.md) |
| A control is missing or shows a wrong value | | The field has another name or form: compare the log's "EQ (format 2): …" line with the lists at the top of `core/eq/profile.js` |
| Every change fails with HTTP 400 or 500 | `eqDecimalFields`, `eqNullFields` (`check --write` tries them) | `encode`, `withDecimals` in `core/eq/profile.js` |
| A change fails with "signed, and still refused" | `signUser` | `bin/kef-now-send`. What it does is in [`api/overview.md`](api/overview.md#signed-changes). Is the PC's clock right? The time is part of the signature. Compare with `python -m pykefcontrol diag HOST --write` (pip install pykefcontrol), which writes the volume it already has |
| "no secure connection" | `signPort` | A firewall, or a firmware without HTTPS |
| "the speaker's certificate is not one KEF Now trusts" | | The text after it says why. A certificate for another address: the speaker got a new one from the router; restart the speaker |
| "the speaker did not take X" | `eqRanges`; `eqConfirmMs` if it did take it | X is the field. If the speaker rounds or renames it, `has` in `core/eq/profile.js` compares too strictly |
| The EQ changes when the input changes | `eqInputsPath` | The speaker keeps an EQ per input, and the copy did not work: the log says "the EQ was not copied to every input". `core/effects/eq-inputs.js` |
| KEF Connect shows another name for the profile than before | | Expected with "Same EQ on all inputs": every input gets the profile that is on, name and all |
| The mic or the output is not found | `micMatch`, `outputMatch` | `list_devices` in `bin/kef-now-measure` |
| "no connection from … to kef-now-…" | | `wire`, `ports_of` in the helper. Take a `pw-dump` while it fails |
| "Another app took over the sweep's sound" | | `wired_only`; `pw-link -l` during the sweep says who |
| The speaker gets too loud, or not loud enough | `autoVolume` | `nextVolume` in `core/tune/plan.js`. The log has each volume and what was heard at it |
| The mic does not hear the speaker | `sweepInput`, `inputSettleMs`, `sweepLevelsDb` | Is the PC's output volume up? Does music play through the KEF? |
| Sweeps are often repeated | `sweepMinSnrDb`, `sweepSeconds` | The log has each one's distance to the background |
| The result is right but no line is drawn while a sweep plays | | `pw-record` writes its file in big pieces: `Live` and `play_and_record` in the helper |
| Treble +3 dB does not measure about +3 dB | `eqSettleMs` | Else the sound does not go to this speaker, or a filter is in between |
| The deepest bass differs from sweep to sweep | `leadInMs` | |
| Measured and predicted differ a lot | `testLevels` (add 0 or -2.5) | `core/tune/fit.js` |
| The sub is said to be silent, too loud or too quiet when it is not | `subKnobDb`, `subFitHz` | `subCheck` in `core/effects/tune.js`, `core/tune/sub.js` |
| Measured bass with the sub differs from the prediction | `subSweep` (`seconds`: 5) | `core/tune/sub.js` |
| The window does not open, or a part looks broken | | The shell's components differ from `tests/qml/stubs`. The real ones are in `/usr/share/omarchy/shell/Ui`; correct the stubs to match, then the window |
| "KEF Now does not answer" | | `omarchy-shell kef-now status` works? Then `cli()` in `Service.qml` |

## 3. Change it

Write the test first, from the real data:

- **An EQ answer:** put the speaker's real block into `tests/core/eq-profile.test.js`, and into `plainEq` in `tests/helpers/fake-speaker.js` so that every
  simulated calibration uses it. This is worth doing even when nothing is wrong.
- **A sound graph:** save it as a fixture in `tests/fixtures/pipewire` (cut down to the fields the others have) and add a case to `Devices` in `tests/test_measure.py`.
- **A recording that is analysed wrongly:** they are 1.3 MB each, so describe it instead: delay, noise, level, and build it with `room()` in `tests/test_measure.py`.
- **How the speaker behaves** (rounds, refuses, is slow): an option of `fakeSpeaker`, as `limits` and `applyMs` are.

Then the change. What has to happen before the running shell has it:

| Changed | Then |
|---|---|
| `~/.config/kef-now/assumptions.json` | Nothing, it applies at once |
| `bin/kef-now-measure`, `bin/kef-now-cli` | Nothing, the next run uses it |
| `core/`, `Model.js`, the plugin's `assumptions.json` | `make omarchy-bundle && omarchy restart shell` |
| `*.qml`, `i18n/en.json` | `omarchy restart shell` |
| `hypr/*.lua` | `hyprctl reload` |

`omarchy restart shell` stops a calibration (your EQ comes back at the next start). The last measurement is kept, so the chart is still there.

The checks, from the repository's root:

```bash
make omarchy-test                                          # the core and the helpers: seconds, no speaker
apps/omarchy/fvoska.kef-now/tests/measure-loopback.sh      # real sweeps in a private, silent PipeWire
make omarchy-test-window                                   # the windows and Service.qml in Qt
make omarchy-test-shell                                    # the bundle in the real Quickshell
```

`omarchy-test-window` needs port 80 on 127.0.0.2 for its pretend speaker: `sudo sysctl net.ipv4.ip_unprivileged_port_start=80` (until the next reboot).
The loopback test keeps WirePlumber away from your real devices by its profile; that part could only be tried with WirePlumber 0.4, so stop any sweep and
look at `wpctl status` after its first run.

Then try it on the speaker again, from the step of this guide that failed.

## 4. Keep what you learned

- A value that proved itself goes into the plugin's `assumptions.json`. Say so in its `unsure`: "Confirmed on an LSX II LT, firmware 2.1.86, 2027-01-05". Take it out of your
  override file, so that the shipped one is what you test.
- What the speaker answered goes into [`api/paths/eq-profile.md`](api/paths/eq-profile.md) ("Response shape", "Last verified"), its status in
  [`api/endpoints.md`](api/endpoints.md) from rumored to verified or broken, and the session into [`capture/findings.md`](capture/findings.md). Surprises go into
  [`quirks.md`](quirks.md): first what was seen, then what it may mean.
- Look through raw output before committing it: it can hold serial numbers, addresses and names of your devices.
- When a step of this guide has passed, note it in [`eq-handoff.md`](eq-handoff.md), so that "not tested" stays true.
