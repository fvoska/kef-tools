#!/bin/bash
# The managed block in ~/.config/hypr/bindings.lua that loads the plugin's own
# hypr/bindings.lua. Sourced by install.sh and uninstall.sh.
#
# The block only names the plugin's file and is guarded, so the bindings
# themselves update with the plugin, and a removed plugin leaves Hyprland
# loading nothing rather than failing.

HYPR_BINDINGS="${XDG_CONFIG_HOME:-$HOME/.config}/hypr/bindings.lua"
HYPR_BLOCK_BEGIN="-- >>> kef-now (managed by kef-tools apps/omarchy/scripts/install.sh)"
HYPR_BLOCK_END="-- <<< kef-now"

hypr_block_present() {
  [[ -f $HYPR_BINDINGS ]] && grep -qxF -- "$HYPR_BLOCK_BEGIN" "$HYPR_BINDINGS"
}

hypr_backup() {
  cp -- "$HYPR_BINDINGS" "$HYPR_BINDINGS.bak.$(date +%s)"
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
  hypr_backup
  local tmp
  tmp="$(mktemp)"
  # Drop the block and the blank line written before it.
  awk -v begin="$HYPR_BLOCK_BEGIN" -v end="$HYPR_BLOCK_END" '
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
  hypr_validate
  echo "Volume keys: given back to the system volume."
}
