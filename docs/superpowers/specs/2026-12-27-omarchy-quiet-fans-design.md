# Quiet fans during calibration (Omarchy)

Date: 2026-12-27. Approved by the owner that day.

**Why:** the owner wants less PC fan noise in the microphone during the sweeps.

**Goals:** the chosen fans stop or slow down for the whole calibration, each with its own setting; afterwards the motherboard controls them again.
**Not now:** graphics card fans, macOS, fan control outside a calibration.
**Must not happen:** a fan the user did not choose changes; the PC overheats; a calibration fails because of the fans; fans stay slow without the user knowing.

## What was measured (2026-12-26, one test, MSI X570-A PRO, NCT6797D, driver `nct6775`)

- Case fans (3, 4) off: no clear change at the UMIK-1. Connector 2 at 30% too: about 3 dB less at 125 to 250 Hz, under 1.5 dB elsewhere. The owner wants the feature knowing this.
- Case fans stopped within 3 s. Connector 2 needed about 10 s to settle.
- After automatic mode (5) was written back, the case fans stayed near 560 RPM (before: 880) for at least 25 s. They were normal after it was written a second time.
  The cause is unknown, and it is not proven that the second write fixed it.
- The owner says connector 2 is the water cooler. Whether it is its fan or its pump is not confirmed.
- The installed helper (2026-12-27): case fans quiet after 5 to 6 s, and at speed 10 to 13 s after a normal stop and after its user side was killed. The BIOS's curves in the chip were unchanged.

## Approaches

| | For | Against |
|---|---|---|
| **1. A root helper, installed once (chosen)** | No password per run; the helper enforces the safety rules | A root-owned program and a permission rule on the system |
| 2. Password at each calibration | Installs nothing | Easy to dismiss by accident |
| 3. User write access to the fan controls | Smallest | Any program can stop the fans; nothing restores them after a crash |

## Settings

In the EQ window's Calibrate tab (first built in the Settings window; moved on the owner's request): a "Quiet fans during calibration" switch, off by default. Below it, one row per connector that reports a speed: its number, its RPM, a name the user can edit, and one of
**Do not change** (default), **Minimum** (a power in percent, 30 at first) or **Off**. Connectors at 0 RPM are not listed, because a pump without a speed signal can be there.
Without the helper, the section says how to install it. Without fans that can be controlled, it is not shown.

## The notice

Next to the switch while it is on, after each calibration that changed fans, in the installer's output and in the README:

> Automatic fan control may not always come back correctly after a calibration. To be sure, shut down the computer and turn it on again.

If the helper sees that the fans did not come back, the message after the calibration says so, and names the fans.

## The helper

- `make omarchy-fans-install` puts it in `/usr/local/libexec`, owned by root, with a polkit rule for the user at the desk, and loads `nct6775` at each start.
  `make omarchy-fans-uninstall` removes all of it. The normal install does not touch any of this.
- The plugin starts it once per calibration with the chosen fans, waits for them to settle, and keeps its input open. When the input closes (end, stop, error, plugin crash), it restores.
- It accepts only connector numbers and percentages. It refuses a connector that is at 0 RPM or not in an automatic mode.
- It also restores at a CPU temperature of 80 °C and after 30 minutes. A second process restores if the helper itself is killed.
- Restoring: write the earlier mode, then compare the speeds with those before the run. If they are too low, write it again, up to three times. A fan that still does not turn is set to 100%.
- Listing the fans needs no root.

If the helper is missing, refuses or stops early, the calibration goes on with normal fans, and the log and the result say so.

## Tests

The helper against a pretend fan folder: each way to restore, the refusals, a restore that needs a second try. The core: the settings, the order of the steps, a calibration without the helper.
On the real PC, with the owner: one calibration, one stopped halfway, and one where the plugin is killed.

## Left to the builder

File names, how the rows look within the window, and how much lower a speed may be before it counts as "not back".
