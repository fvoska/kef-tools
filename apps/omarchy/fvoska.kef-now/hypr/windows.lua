-- KEF Now: the Settings and EQ windows float, centered, at their own size.
-- Hyprland's float toggle still tiles them. The titles must stay the ones in
-- SettingsWindow.qml and EqWindow.qml (en dash).
--
-- Loaded from ~/.config/hypr/bindings.lua by a block that
-- apps/omarchy/scripts/install.sh adds; edits here apply on `hyprctl reload`.

o.window({ class = "^org.quickshell$", title = "^KEF Now – Settings$" }, { float = true, center = true, size = { 460, 640 } })
o.window({ class = "^org.quickshell$", title = "^KEF Now – EQ$" }, { float = true, center = true, size = { 1000, 700 } })
