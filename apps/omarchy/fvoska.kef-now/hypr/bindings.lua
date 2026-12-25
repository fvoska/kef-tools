-- KEF Now: the keyboard's volume and media keys drive the KEF speaker over the
-- network, but only while it is on. This file binds nothing itself: it defines
-- kef_now_keys(on), which the plugin calls (core/effects/keys.js) through
-- `hyprctl eval` when the speaker comes on, goes to standby or is lost, and
-- after each Hyprland reload. While the speaker is off, or the plugin does
-- not run, the keys are Omarchy's own.
--
-- While the speaker is on, bin/kef-now still hands the media keys on to
-- Omarchy's media service when the speaker is not the player (a desktop
-- player on USB).
--
-- Loaded from ~/.config/hypr/bindings.lua by a block that
-- apps/omarchy/scripts/install.sh adds; edits here apply on `hyprctl reload`.

local kef = os.getenv("HOME") .. "/.config/omarchy/plugins/fvoska.kef-now/bin/kef-now"

-- key, ours: description and action, Omarchy's: description and action (the
-- same as in /usr/share/omarchy/default/hypr/bindings/media.lua), repeating
local keys = {
  { "XF86AudioRaiseVolume", "KEF volume up", "up", "Volume up", { audio = "raise" }, true },
  { "XF86AudioLowerVolume", "KEF volume down", "down", "Volume down", { audio = "lower" }, true },
  { "XF86AudioMute", "KEF mute", "mute", "Mute", { audio = "mute-toggle" } },
  { "XF86AudioPlay", "KEF play/pause", "play-pause", "Play", { ipc = "media.playPause" } },
  { "XF86AudioPause", "KEF play/pause", "play-pause", "Pause", { ipc = "media.playPause" } },
  { "XF86AudioNext", "KEF next track", "next", "Next track", { ipc = "media.next" } },
  { "XF86AudioPrev", "KEF previous track", "previous", "Previous track", { ipc = "media.previous" } },
}

local taken = false

-- Global: `hyprctl eval` runs in the config's Lua state.
function kef_now_keys(on)
  if on == taken then return end
  taken = on
  for _, k in ipairs(keys) do
    local options = { locked = true, repeating = k[6] }
    if on then
      o.rebind(k[1], k[2], kef .. " " .. k[3], options)
    else
      o.rebind(k[1], k[4], k[5], options)
    end
  end
end
