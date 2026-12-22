-- KEF Now: the Settings window floats, centered, at its own size. Hyprland's
-- float toggle still tiles it. The title must stay the one in
-- SettingsWindow.qml (en dash).
--
-- Loaded from ~/.config/hypr/bindings.lua by a block that
-- apps/omarchy/scripts/install.sh adds; edits here apply on `hyprctl reload`.

o.window({ class = "^org.quickshell$", title = "^KEF Now – Settings$" }, { float = true, center = true, size = { 460, 640 } })
