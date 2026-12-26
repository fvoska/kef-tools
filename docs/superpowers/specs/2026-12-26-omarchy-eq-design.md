# KEF Now EQ window and room tuning (Omarchy)

Date: 2026-12-26. Scope: `apps/omarchy/fvoska.kef-now`, plus docs. The macOS
app is not changed; it comes later. Where it stands: [`docs/eq-handoff.md`](../../eq-handoff.md).

## Why

The speaker's EQ is a handful of coarse controls (desk mode, wall mode, treble,
bass extension, subwoofer settings), today reachable only from the KEF Connect
phone app, and there is no way to see what they do in the room. The user wants
to set them from the PC, measure what each one really does at the listening
position, and get as close to a target curve as those controls allow, without
guessing.

The `rew-kef` repository planned a separate Python web app around Room EQ
Wizard (REW). It has research and no code. What still applies moves to
[`docs/room-tuning.md`](../../room-tuning.md); this design replaces its plan.

## Goals

1. An EQ window of its own, opened from the card, with KEF's EQ controls.
2. Calibration in that window that runs unattended: import a mic calibration
   file, press one button, leave the room, come back to a measured, applied and
   saved result, with a chart of what each setting did.
3. Save the result as a named profile and apply it in one click.
4. Everything nobody has checked on the real speaker or mic yet is in one
   file, can be changed without a build, and has a command that checks it.

## Non-goals

- Parametric EQ, or exporting PEQ filters for other players.
- macOS (later). Several listening positions (later, see Tune). A moving mic.
- Driving REW.

## Anti-goals

- Leaving the speaker on a test setting. Cancel, an error, closing the window
  or a lost connection puts the user's EQ back; after a crash the next start
  does, unless the EQ was changed since.
- Undoing a change made in KEF Connect by writing back an old copy.
- Claiming a prediction is a measurement. The two are always labelled.
- A loud surprise: the sweep level starts low, and there is a level check.

## Approaches

| | Trade-off |
|---|---|
| **KEF Now sweeps by itself (picked)** | One window, nothing else to run. We own the measuring code and check it against REW once. |
| Drive REW over its HTTP API | Proven measuring, but REW must run, and starting sweeps through its API needs its paid Pro upgrade. |

The user picked the first on 2026-12-26 ("do as much as you can in terms of
coding and let me do test later").

Where the parts run:

- **Core (JS, `core/`)**: EQ state, the measuring order, prediction, the
  suggestion, profiles. Pure and tested in node, like the rest of the plugin.
  Prediction must follow a slider as it moves, so it can't be in a helper
  process.
- **Helper (Python + NumPy, `bin/kef-now-measure`)**: sound devices, the
  calibration file, one sweep (play, record, analyse). One command per sweep,
  one JSON answer, so cancelling is killing the process.
- **QML**: draws views and sends events, no rules.

## Behaviour

### EQ window

- Opened from the card (E key or button) or
  `omarchy-shell fvoska.kef-now eq`. Three tabs on the left (Calibrate, Controls,
  Profiles), the pictures on the right.
- Controls: desk mode and its level, wall mode and its level, treble, bass
  extension, phase correction, balance; number of subwoofers, KEF's presets for
  its own subs, wireless adapter, crossover (sub and speakers), level, polarity.
  Each says what it is for and, once measured, what it does in this room at the
  level it is at.
- A change shows at once and is written at once (coalesced while dragging).
  The speaker's EQ is one block, so a write reads the block, changes only the
  touched fields and sends the rest back as the speaker gave it.
- While the window is open the EQ is read every few seconds, so changes made
  in KEF Connect appear.
- Reset puts back the settings from when the window opened.
- Ranges come from the speaker when it gives them, else from the assumptions.

### Tune

One button, **Calibrate**, does everything, so the user can leave the room and
come back to a finished result (asked for on 2026-12-26).

What it needs first: a mic. The UMIK-1 and the KEF output are picked by name;
the calibration file is asked for once (copied into the app's config folder);
the target is Harman unless changed (Flat, B&K, or a file with
`frequency dB` lines).

What it does:

1. **Get ready.** Wakes the speaker and selects the PC's input if needed. Keeps
   the PC from sleeping until the run ends.
2. **Level check, while the user is still there.** A quiet sweep first, then the
   sweep level is worked out from it: loud enough over the background, never
   above a limit. If the loudest sweep is still too quiet, the speaker is turned up in steps, to the highest volume set in Settings or
   60; the user can set a volume in its place. Theirs comes back at the end, whatever happens. Anything wrong (no mic, too quiet, clipping, something
   playing) is said now, not after ten minutes.
3. **Countdown** to leave the room.
4. **Measure.** The user's own EQ, neutral (desk and wall off, treble 0, bass
   standard; everything else stays), then a few levels of each setting, and
   neutral once more to see that nothing moved. The response of an EQ is swept
   with both speakers together (used for the bass) and each alone (used for the
   treble); what one setting changes takes one sweep with both. A noisy or
   failed sweep is retried after a wait.
5. **Suggest.** The combination with the smallest error to the target between
   the fit limits; among near-equals, the one that changes least. The level is
   free (only the shape counts). Deep dips count only up to a cap, because no
   EQ fills a cancellation.
6. **Verify and refine.** Apply it and sweep. If the result differs from the
   prediction, correct the model with what was measured and try again, a few
   rounds at most.
7. **Finish.** The best *measured* EQ stays on, which can be the one the user
   had. It is saved as a profile with the date, and a notification says so. "Put
   back my old EQ" is one click.

A run that can't finish puts the user's EQ back and says why.

Afterwards the user can move every control and watch the predicted curve, sweep
those settings ("Measure once"), and save them as a profile. The last
measurement is kept across shell restarts.

Prediction: the effect of a setting is the difference in dB between its sweep
and the neutral one; between measured levels it is interpolated; the effects of
different settings add up. This independence is an assumption; the verify sweeps
are what test it.

**Subwoofer** (asked for on 2026-12-26; the user has a PreSonus Sub8, and any sub must
work). With a sub set, calibration also finds the crossover, the sub's level and its
polarity, before the other settings. A sub and the speakers add up as waves, so changes in dB do
not add up; but three bass sweeps at one crossover (normal, inverted, louder) give the
speakers' part, the sub's part and how they meet, and from those every level and both
polarities. The first crossover is swept before the countdown: a sub that is off, or whose own knob is far
from where KEF's level can reach, is said while the user is there. The sub's
level then takes part in the fit with the other settings.

**Watching it** (asked for on 2026-12-26). While a sweep plays, the curve is drawn from what the
mic hears, with a moving head. What is done stays as faint lines, and a row of labels shows
what is done, what is on and what comes, each with its distance to the target.

**Looking at it afterwards.** Three pictures: the room (before, predicted, measured); each
setting, with what it *typically* does as the default and what it does *here* over it; and all sweeps, a list
of every swept EQ by its distance to the target, each of which can be drawn. Before a full calibration, typical
effects give a rough prediction, named as such. A suggestion only uses measured ones.

**Later: several listening positions.** The user will measure in several spots
and choose between the best result at the main seat and the most even one across
all of them. So a measurement is stored as a list of positions (one for now),
and the fit takes that list with a weight for each.

### Profiles

Named; hold the EQ settings, the target, and the measured curves before and
after. Apply writes the profile's settings. Kept in
`~/.config/kef-now/eq-profiles.json`.

KEF Connect's profiles that are on the speaker are listed too (asked for on 2026-12-26), with the inputs that use them. One can be used, which
writes all of it with its name, or kept as a copy. KEF Connect's other profiles are not on the speaker and cannot be read.

### All inputs

The speaker has an EQ for each input. The user wants the same one everywhere (2026-12-26), so what is set in KEF Now goes to all of them a
moment after the last change, and at the end of a calibration, never during one. Opening the window changes nothing. An input's own EQ is
kept as a profile before it is replaced. A switch turns it off.

### Assumptions

`fvoska.kef-now/assumptions.json` lists every value that is a guess until
tested: what it is, why it is a guess, and how to tell. A user file,
`~/.config/kef-now/assumptions.json` (`{ "name": value }`), overrides any of
them live. `kef-now check` tests what can be tested against the
speaker and the mic and prints, for each, confirmed, wrong (with the line to
put in the override file) or can't tell. Recordings are kept (newest sweeps
only) so an analysis can be redone without sweeping again.

### Command line

Everything the window does can be done with `kef-now` (asked for on 2026-12-26). `core/cli.js` turns a command into the same
events a click sends, and answers from the same views, so there is one set of rules. `bin/kef-now-cli` only asks, waits and prints.
A calibration started there runs in the plugin, with or without the window.

### The Linux sound path

Sweeps go through PipeWire, which holds the devices (ALSA under it is the driver layer).
What that needs: streams linked by hand to the speaker and the mic, and checked, as EasyEffects takes over any stream the session manager connects;
a near-silent lead-in, as a sleeping output swallows the first moment; the volumes on
the PC read with every sweep, as another app can change them; the same speaker over AirPlay never picked by
itself; anything else that plays on the output named; and a warning while EasyEffects or any other filter sits between
music and the speaker, found by following the links back from the speaker's output.

## Constraints

- The shell's JS engine rules in `tests/lint.test.js` hold.
- The helper needs `python-numpy` and PipeWire's `pw-play` / `pw-record`. The
  EQ controls must work without them.
- The speaker API is reverse engineered. The EQ block's format comes from
  `pykefcontrol` 1.0.2 (MIT), validated by its author on an LS50 Wireless II,
  not on the LSX II LT.

## Left to the builder

Layout inside the window, colours (from the theme), file formats of the kept
measurement.
