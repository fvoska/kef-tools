# EQ window and calibration: where it stands

Written 2026-12-26, at the end of the session that built it, for whoever goes on (a person or a Claude Code session on the
owner's PC). Branch `claude/busy-euler-3sp2hy`.

| Read | For |
|---|---|
| This file | What is done, what is only assumed, what was decided and why, what was learned the hard way |
| [`eq-test-guide.md`](eq-test-guide.md) | Testing on the real speaker, step by step, and fixing what turns up |
| [`room-tuning.md`](room-tuning.md) | How the measuring works and why |
| [the design](superpowers/specs/2026-12-26-omarchy-eq-design.md) | What it should do |
| [`apps/omarchy/README.md`](../apps/omarchy/README.md) | Using it, the command line, the files |

## The one thing to know

It was built in a cloud container. On the owner's PC so far (2026-12-26, LSX II LT, firmware 2.2.91):

- `kef-now check` passes: the EQ is read in the assumed format, the speaker lists its ranges, and the mic and the output are found by name.
- `kef-now check --write` was refused (HTTP 401) at first. With signed changes (`bin/kef-now-send`) it passes: the speaker takes a change in
  40 ms, and nothing else in the EQ moves.
- The EQ window opens and scrolls. The wheel moved the sliders; fixed.
- The speaker lists a profile for each of its seven inputs. `kef-now profile`, `kef-now eq-all` and the window's list never got them: a timer of 0 ms
  does not fire in the shell ([`quirks.md`](quirks.md)). Fixed.
- The same EQ on all inputs works, by `kef-now eq treble …`: copied to the six others in under 2 seconds, and Optical, Bluetooth and HDMI each had it when selected,
  also when the input was changed right after the change. What they had before is in Profiles, value for value.
- Switching profiles failed: the speaker loses some of many fields that change at once ([`quirks.md`](quirks.md)). Writes are now sent again until
  they hold. A calibration's test settings go the same way.
- The Profiles tab shows cards under "On the speaker" and "Only on this PC", with a green circle on the active one (the owner's wish).
  Only one on the speaker can be active; a saved copy with the same settings says so in words.
- KEF Connect's profiles that no input uses are not on the speaker (searched, see [`eq-inputs.md`](api/paths/eq-inputs.md)). The owner wants to switch to them: KEF Now
  remembers each one, whole, when the speaker has it while the EQ window is open or a command reads the EQ (`kefConnect` in `eq-profiles.json`). The owner turned on a second one ("Normal") in the app: it showed as active, for USB only, with "Expert" on the other inputs. Switching between the two from KEF Now works, on all inputs.
- The window tests run here with Qt 6.12. They found "Used by undefined" in the Profiles tab; fixed. `service.sh` needs no `sysctl` this way:
  `unshare -rn sh -c 'ip link set lo up; exec tests/qml/service.sh'`.

- The owner started a calibration (2026-12-26, 23:42) and stopped it after 9 sweeps. The mic heard the speaker from -20 dB on; the automatic volume went from 30 to 40; one
  sweep of three with the sub was "notHeard" and was fine when repeated (why is not known). After Stop the volume and the EQ were back.

**No calibration has run to its end on the real speaker.** The next tests are planned on the owner's Mac, which is quieter.

**macOS** ([design](superpowers/specs/2026-12-26-macos-eq-design.md)): part 1, the `kef-now` command without the shell, is written. It is tested on Linux only: against the real speaker
for the EQ and profiles (silent), and with pretend sound devices for sweeps (`tests/host.sh`). Nothing of it has run on a Mac. Part 2, the EQ window in the Mac app, is not begun.

Next, in this order:

1. On the Mac: `make macos-cli`, then the steps in [`apps/macos/README.md`](../apps/macos/README.md#eq-and-calibration-in-a-terminal).
2. `kef-now check --write --sound --cal FILE`, with the mic at the listening position: the first real sweeps. Then the rest of the test guide.

| | How it was tested |
|---|---|
| Calibration, sub, profiles, commands | The real core against a simulated speaker, room and sub (over 450 tests, `tests/core`) |
| Sweeps, live curve, sound routes | Real `pw-play` / `pw-record` / PipeWire 1.0.5 with virtual devices (`tests/measure-loopback.sh`) |
| EasyEffects | The real app, 7.1.6, in the container. Its sound graph is kept in `tests/fixtures/pipewire` |
| Mic files | The owner's two real UMIK-1 files, `tests/fixtures/umik-1` |
| `Service.qml`, the windows, `kef-now` | Real files in the engines of Qt 6.4 and 6.12, with stand-ins for the shell's modules (`tests/qml`) |
| KEF's sub presets | Every combination compared with pykefcontrol's own code: the same |

Not tested at all: Quickshell itself (its `Process`, `FileView`, IPC), the look with the shell's
real components, WirePlumber 0.5, Hyprland's window rule, `notify-send`, `systemd-inhibit`, the file dialog.

## Most likely to need a fix

1. **The first real sweeps.** Levels, delays and noise are simulated so far. `kef-now check --write --sound` tells.
2. **What else 2.2.91 refuses.** Any change that gets a 401 is signed, whatever it is. If all of them are, each volume step starts a process
   (about 50 ms, and the secure connection): then a helper that stays on would be better.
3. **The shell's components.** Their properties were taken from how `SettingsWindow.qml` uses them.
4. **Device names, the wake-up time of the USB input, sub crossovers**: all in `assumptions.json`.

## Decided by the owner

- KEF Now does the sweeps itself; REW is not used. (REW's API needs its paid Pro upgrade for sweeps.)
- As automated as possible: one button, leave the room, come back to a calibrated speaker.
- Works in the window and on the command line, all of it.
- Any subwoofer; the owner has a PreSonus Sub8. KEF's own presets are in the controls.
- Both speakers together for the bass and for single settings, each alone for the treble.
- Each setting shows what it typically does and what it does in this room; every swept configuration can be seen.
- Sweeps are drawn live.
- The same EQ on all inputs: what is set in KEF Now, a calibration too, is copied to every input (`sameEq` in the settings, on by default). An EQ that
  an input would lose is kept as a profile first.
- KEF Connect's profiles that are on the speaker show in the Profiles tab.
- The level check sets the speaker's volume by itself when the sweeps are too quiet; the user can set a volume in its place.
- A warning when EasyEffects or something similar changes the sound.
- The mic files are committed for the tests; in the app the user picks their own.
- What is only assumed must be easy to change after testing.
- **Later:** several listening positions, with the choice between the best result at the main seat and the most even one across all.
  macOS after Omarchy.

## Rules the code keeps

- **The user's EQ is never lost.** Before a test setting goes out, the user's EQ is saved to disk (`tune.restore` in
  `calibration.json`). Stop, an error, a closed window, a lost speaker and a dead shell all lead back to it. Every one of these has a test.
- **The user's volume always comes back**, the same way, unless someone turned it since. The automatic volume only goes up, in steps, after
  the loudest sweep was too quiet, and never over the highest volume set in Settings (or `autoVolume.highest`).
- **The best *measured* EQ wins**, never the best predicted one, and the user's own EQ takes part.
- **A write changes only its own fields.** The speaker takes the EQ as one block, so each write reads it first. Else it would undo what
  KEF Connect changed.
- **No bare guesses.** A value nobody checked is an entry in `assumptions.json`. A test makes sure each entry is used.
- **One set of rules.** Windows and commands send the same events (`core/events.js`); QML and the command line only show and ask.

## Learned the hard way

Sound on Linux:

- EasyEffects takes *every* stream the session manager connects, also one with a target, and `node.dont-move` does not stop it. So sweeps start
  unconnected (`--target 0`) and `kef-now-measure` links the ports itself, then checks the links.
- `pw-dump` prints more than one JSON list when something changes while it reads. Parse them all.
- A virtual source has only "monitor" ports.
- New outputs often start at 40% volume (24 dB down). Outputs sleep after a few seconds and may swallow the first moment.
- The KEF can be there twice, by cable and over AirPlay, with the same name.

Measuring:

- Real recordings lie 50 dB and more below full scale. The first version aligned levels by 24 dB at most and would have failed on the first
  real sweep; the simulated room now sits at -58 dB.
- With the mic 5 cm nearer to one speaker, both together cancel from about 3.4 kHz.
- The 90° and 0° files of the same UMIK-1 differ by 6 dB at 20 kHz.
- Correcting the model and sweeping again gained less than 0.1 dB in simulated rooms: one extra round is enough.

Qt and the shell:

- `Item` properties such as `y` cannot be declared again; the window would not load.
- In QML an `id` wins over a property of the same name.
- The shell's JS engine is far slower than node: working out a suggestion with a sub took 0.3 s there, 0.03 s in node.
- The wheel over a slider moved it, inside a pane that scrolls: `LimitSlider.wheelMoves` is off there. And a scroll bar lay over the sliders' ends.
- The engine's other traps (`return x = f()`, no timers) are in [`quirks.md`](quirks.md) and `tests/lint.test.js`.

KEF:

- Firmware 2.2.91 refuses unsigned EQ writes (401) but answers reads. The shell cannot accept KEF's certificate, hence `bin/kef-now-send`.
- KEF's LSX II manual gives −6 to 0 dB for desk and wall mode and ±2 dB for treble; pykefcontrol, from KEF's app, −10 to 0 and ±3. The speaker's
  own list is used when it gives one, test levels are scaled to fit, and a level it refuses is skipped.
- The LSX manual says 170 Hz ± 1 octave for desk mode and about 300 Hz and below for wall mode. The other typical curves are guesses.
- The speaker keeps a profile per input and loads it with the input; the ones no input uses are not on the speaker *(claimed by go-kef-w2)*. The row of
  the input that is selected is old until it is left, so what is on counts for it.
- An input's profile can have no id and no name, and several such inputs can have different EQs. They are not one profile (`shared` in `core/eq/profile.js`).
- `subwooferOut` is on by default, also without a sub. The number of subs decides.

## Open

- Everything in "Most likely to need a fix".
- Several listening positions: measurements are stored as a list of positions already, and `core/tune/fit.js` takes them with weights. Missing: the flow
  for moving the mic, and the choice in the window and on the command line.
- KEF Connect's profiles that no input uses: where the app keeps them is not known. A capture of the app while it lists them would tell
  ([`capture/capture-workflow.md`](capture/capture-workflow.md)). For now: turn one on in KEF Connect, and "Keep a copy" in KEF Now.
- Offered, not answered: show the output as "LSX II LT (USB)" in place of PipeWire's "LSX II LT Analog Stereo", which is only the name of its plain
  stereo template (`list_devices` in `bin/kef-now-measure`).
- macOS: the EQ window (part 2 of the design).
- More crossovers around the best one; two subs in different places; the bass limiter at high volume.
- The Music Assistant token can only be set in Settings (a command would show it in the process list).
- `rew-kef` is unchanged. It had only planning notes; what still applies is in `room-tuning.md`.
- KEF's, ManualsLib's and PreSonus's sites refuse automated readers. The LSX II LT manual, read by a person, could replace the guesses in `typicalEffects`
  and `eqRanges`.
- A cloud environment "KEF tools" was made for these two repositories (test tools installed at start, REW's site allowed). Its setup script has not
  run in a fresh session yet.
