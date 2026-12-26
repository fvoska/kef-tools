#!/bin/bash
# Undo install.sh: give the volume keys back, remove the Settings window rule,
# disable the plugin, and remove the links. Settings in ~/.config/kef-now stay.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=hypr-block.sh
source "$here/scripts/hypr-block.sh"

dest="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins/fvoska.kef-now"

hypr_block_remove
hypr_windows_remove
hypr_validate || true
omarchy plugin disable fvoska.kef-now >/dev/null 2>&1 || true
[[ -L $dest ]] && rm -- "$dest"
for helper in kef-now kef-now-measure; do
  if [[ -L $HOME/.local/bin/$helper ]]; then rm -- "$HOME/.local/bin/$helper"; fi
done

echo "Uninstalled. Settings remain in ${XDG_CONFIG_HOME:-$HOME/.config}/kef-now."
