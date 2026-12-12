#!/bin/bash
# Undo install.sh: give the volume keys back, disable the plugin, and remove
# the links. Settings in ~/.local/state/kef-now stay.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=hypr-block.sh
source "$here/scripts/hypr-block.sh"

dest="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins/fvoska.kef-now"

hypr_block_remove
omarchy plugin disable fvoska.kef-now >/dev/null 2>&1 || true
[[ -L $dest ]] && rm -- "$dest"
[[ -L $HOME/.local/bin/kef-now ]] && rm -- "$HOME/.local/bin/kef-now"

echo "Uninstalled. Settings remain in ${XDG_STATE_HOME:-$HOME/.local/state}/kef-now."
