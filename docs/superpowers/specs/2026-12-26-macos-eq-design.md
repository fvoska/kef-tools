# EQ and calibration on macOS: commands first, then a window

Date: 2026-12-26. Agreed with the owner in the conversation of that day.

**Why:** the owner's Mac is quieter than the PC, so sweeps there have less noise. The KEF (USB) and the UMIK-1 are then both on the Mac.

**Goals:** `kef-now` works on a Mac without the Omarchy shell, with the same rules and results; then an EQ window in the Mac app.
**Not now:** AirPlay for sweeps; sharing profiles between computers (copy the file); Roon, Music Assistant and `find` on the Mac's command line (the app has them).
**Must not happen:** the user's EQ or volume is lost; Omarchy changes.

## Approaches

| | For | Against |
|---|---|---|
| **One shared core (chosen)** | One set of rules, a fix helps both | The commands need Node and Python |
| All in Swift | Nothing to install | Two calibrations that drift apart |
| The Mac only plays and records | Small | The PC stays on, and its noise is why |

## Part 1: the commands

- `host/kef-now-host.js` (Node) runs `build/kef-core.js` and gives it the ports that `Service.qml` gives it in the shell. `bin/kef-now-cli` starts one per command and
  talks to it in JSON lines; with the Omarchy shell there it asks that, as before.
- It ends when the CLI closes its input: a run is stopped first, and it waits until the EQ is back, copied and saved. Ctrl+C does not reach it.
- One at a time (a lock file): a second one would take a running calibration for one that died, and put the EQ back in the middle of it.
- Without a shell that stays on, `progress`, `calibrate now`, `--no-wait`, `eq undo` and the windows do not apply; it says so.
- Sound: `bin/kef-now-measure` gets a second way to play and record, PortAudio (`sounddevice`), used on macOS. Analysis is the same code.
- macOS's own commands stand in for Linux's: `pbcopy`, `caffeinate`, `osascript`, `open`.
- `make macos-cli` puts it on the PATH, with its Python packages in a folder of its own.

## Part 2: the window (after part 1 works on the Mac)

An EQ window in `apps/macos` with Calibrate, Controls, Profiles and the room's chart, in SwiftUI. The app runs the same bundle in JavaScriptCore, with the same ports in Swift, and
draws the core's `eq` and `live` views. It cannot be built on the Linux PC: work on it on the Mac, with `swift build` and `swift test`.
