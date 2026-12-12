-- KEF Now: the keyboard's volume keys drive the KEF speaker's master volume
-- over the network instead of the PC's output level. bin/kef-now falls back
-- to the system volume when the speaker is in standby or unreachable.
--
-- Loaded from ~/.config/hypr/bindings.lua by a block that
-- apps/omarchy/scripts/install.sh adds; edits here apply on `hyprctl reload`.
-- Replaces Omarchy's defaults ({ audio = "raise" / "lower" / "mute-toggle" }).

local kef = os.getenv("HOME") .. "/.config/omarchy/plugins/fvoska.kef-now/bin/kef-now"

o.rebind("XF86AudioRaiseVolume", "KEF volume up", kef .. " up", { locked = true, repeating = true })
o.rebind("XF86AudioLowerVolume", "KEF volume down", kef .. " down", { locked = true, repeating = true })
o.rebind("XF86AudioMute", "KEF mute", kef .. " mute", { locked = true })
