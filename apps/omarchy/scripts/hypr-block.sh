#!/bin/bash
# The managed blocks in ~/.config/hypr/bindings.lua that load the plugin's own
# hypr/*.lua files. Sourced by install.sh and uninstall.sh.
#
#   kef-now          hypr/bindings.lua: the volume and media keys (optional)
#   kef-now windows  hypr/windows.lua: the Settings window floats (always)
#
# A block only names the plugin's file and is guarded, so the rules
# themselves update with the plugin, and a removed plugin leaves Hyprland
# loading nothing rather than failing.

HYPR_BINDINGS="${XDG_CONFIG_HOME:-$HOME/.config}/hypr/bindings.lua"
HYPR_BLOCK_BEGIN="-- >>> kef-now (managed by kef-tools apps/omarchy/scripts/install.sh)"
HYPR_BLOCK_END="-- <<< kef-now"
HYPR_WINDOWS_BEGIN="-- >>> kef-now windows"
HYPR_WINDOWS_END="-- <<< kef-now windows"

# hypr_has <first line of a block>
hypr_has() {
  [[ -f $HYPR_BINDINGS ]] && grep -qxF -- "$1" "$HYPR_BINDINGS"
}

hypr_block_present() { hypr_has "$HYPR_BLOCK_BEGIN"; }
hypr_windows_present() { hypr_has "$HYPR_WINDOWS_BEGIN"; }

# A new backup each time, also for two changes in the same second.
hypr_backup() {
  local backup n=1
  backup="$HYPR_BINDINGS.bak.$(date +%s)"
  while [[ -e $backup ]]; do
    backup="$HYPR_BINDINGS.bak.$(date +%s).$n"
    n=$((n + 1))
  done
  cp -- "$HYPR_BINDINGS" "$backup"
}

hypr_validate() {
  command -v hyprctl >/dev/null || return 0
  hyprctl reload >/dev/null
  local errors
  errors="$(hyprctl configerrors 2>/dev/null | sed '/^[[:space:]]*$/d')"
  if [[ -n $errors ]]; then
    echo "Hyprland reports config errors:" >&2
    echo "$errors" >&2
    return 1
  fi
}

# hypr_remove <first line> <last line>: drops the block and the blank line
# written before it.
hypr_remove() {
  hypr_has "$1" || return 0
  hypr_backup
  local tmp
  tmp="$(mktemp)"
  awk -v begin="$1" -v end="$2" '
    $0 == begin { skip = 1; if (held) held = 0; next }
    skip && $0 == end { skip = 0; next }
    skip { next }
    held { print ""; held = 0 }
    $0 == "" { held = 1; next }
    { print }
    END { if (held) print "" }
  ' "$HYPR_BINDINGS" >"$tmp"
  cat -- "$tmp" >"$HYPR_BINDINGS"
  rm -f -- "$tmp"
}

hypr_block_add() {
  if hypr_block_present; then
    echo "Volume keys: already handed to the speaker."
    return 0
  fi
  if [[ ! -f $HYPR_BINDINGS ]]; then
    echo "No $HYPR_BINDINGS; skipping the volume keys." >&2
    return 0
  fi
  hypr_backup
  cat >>"$HYPR_BINDINGS" <<EOF

$HYPR_BLOCK_BEGIN
-- The keyboard's volume keys drive the KEF speaker (see the plugin's hypr/bindings.lua).
-- Remove with: make omarchy-uninstall, or install.sh --no-volume-keys
local kef_now_bindings = os.getenv("HOME") .. "/.config/omarchy/plugins/fvoska.kef-now/hypr/bindings.lua"
if loadfile(kef_now_bindings) then dofile(kef_now_bindings) end
$HYPR_BLOCK_END
EOF
  hypr_validate
  echo "Volume keys: handed to the speaker."
}

hypr_block_remove() {
  hypr_block_present || return 0
  hypr_remove "$HYPR_BLOCK_BEGIN" "$HYPR_BLOCK_END"
  hypr_validate
  echo "Volume keys: given back to the system volume."
}

hypr_windows_add() {
  if hypr_windows_present; then
    echo "Settings window: already floats."
    return 0
  fi
  if [[ ! -f $HYPR_BINDINGS ]]; then
    echo "No $HYPR_BINDINGS; the Settings window will tile." >&2
    return 0
  fi
  hypr_backup
  cat >>"$HYPR_BINDINGS" <<EOF

$HYPR_WINDOWS_BEGIN
-- KEF Now's Settings window floats (see the plugin's hypr/windows.lua).
-- Remove with: make omarchy-uninstall
local kef_now_windows = os.getenv("HOME") .. "/.config/omarchy/plugins/fvoska.kef-now/hypr/windows.lua"
if loadfile(kef_now_windows) then dofile(kef_now_windows) end
$HYPR_WINDOWS_END
EOF
  hypr_validate
  echo "Settings window: floats (hypr/windows.lua)."
}

hypr_windows_remove() {
  hypr_windows_present || return 0
  hypr_remove "$HYPR_WINDOWS_BEGIN" "$HYPR_WINDOWS_END"
  echo "Settings window: rule removed."
}
