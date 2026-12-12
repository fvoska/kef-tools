-- KEF Now: the keyboard's volume keys drive the KEF speaker's master volume
-- over the network instead of the PC's output level. bin/kef-now falls back
-- to the system volume when the speaker is in standby or unreachable.
--
-- The media keys drive the speaker while it is the player (AirPlay, Cast,
-- Spotify Connect, or cliamp feeding it); otherwise they go on to Omarchy's
-- media service, as before.
--
-- Loaded from ~/.config/hypr/bindings.lua by a block that
-- apps/omarchy/scripts/install.sh adds; edits here apply on `hyprctl reload`.
-- Replaces Omarchy's defaults ({ audio = "raise" / "lower" / "mute-toggle" } and
-- { ipc = "media.playPause" / "media.next" / "media.previous" }).

local kef = os.getenv("HOME") .. "/.config/omarchy/plugins/fvoska.kef-now/bin/kef-now"

o.rebind("XF86AudioRaiseVolume", "KEF volume up", kef .. " up", { locked = true, repeating = true })
o.rebind("XF86AudioLowerVolume", "KEF volume down", kef .. " down", { locked = true, repeating = true })
o.rebind("XF86AudioMute", "KEF mute", kef .. " mute", { locked = true })

o.rebind("XF86AudioPlay", "KEF play/pause", kef .. " play-pause", { locked = true })
o.rebind("XF86AudioPause", "KEF play/pause", kef .. " play-pause", { locked = true })
o.rebind("XF86AudioNext", "KEF next track", kef .. " next", { locked = true })
o.rebind("XF86AudioPrev", "KEF previous track", kef .. " previous", { locked = true })
