# KEF Now (macOS): warn about another app in front of the volume keys

**Why.** The volume keys sometimes stop reaching KEF Now with no error. Another app with an
active event tap in front of ours can swallow them, and KEF Now never sees the press.
Observed 2026-12-23: BetterDisplay's tap was newer than ours although the app itself had
started earlier.

**Confirmed later the same day.** With BetterDisplay in front, the volume keys did not move
the speaker's volume; with its volume control turned off, they worked at once. The log also
showed its tap go away and come back in front three times while BetterDisplay kept running.
What makes it do that is not known.

**Goal.** Settings → Volume names the apps that can take the volume keys before KEF Now.

**Non-goals.** Proving that a press was taken (macOS does not say). A warning in the menu bar
panel. Moving our tap to the front automatically.

## Rules

- A tap counts when it is enabled, active (not listen-only), covers system-defined events,
  is not limited to one process, belongs to another process, and is probably in front of ours.
- In front: any HID-level tap, or a session-level tap that is newer than ours.
  `CGGetEventTapList` lists newest first (observed 2026-12-23, macOS 27, for head and tail
  inserts alike; not documented). A newer tap added at the tail would be a false warning.
- Checked by the existing two-second timer. Goes away when the conflict does.
- All apps are named. A permission or tap error replaces the warning.
- One log line when the conflict starts, changes or stops.

## Approaches

- **Read the tap list (picked).** Works for any app.
- List of known apps: misses others, and warns when there is no conflict.
- Move our tap to the front automatically: two apps could fight, and the cause was unproven then.
  Not needed since: turning off the other app's volume control is enough.

## Plan

1. `KefKit/VolumeKeyConflict.swift`: the rules, the message and the tap-list reader; unit tests.
2. `VolumeHotkeys`: check in `reconcile()`, log changes. `SettingsView`: show the line.
3. README, full tests, bundle build, check of the rules against the live tap list.
