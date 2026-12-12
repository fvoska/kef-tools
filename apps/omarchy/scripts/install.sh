#!/bin/bash
# Link the plugin into Omarchy's plugin folder, enable it (bar widget and
# service), and put the kef-now helper on PATH. Re-running is safe; a link
# means edits in this repo reach the shell as soon as they are saved.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
src="$here/fvoska.kef-now"
dest="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins/fvoska.kef-now"
bin="$HOME/.local/bin"

omarchy plugin validate "$src"

if [[ -L $dest ]]; then
  ln -sfn "$src" "$dest"
elif [[ -e $dest ]]; then
  echo "$dest exists and is not a link; remove it first." >&2
  exit 1
else
  mkdir -p "$(dirname "$dest")"
  ln -s "$src" "$dest"
fi

mkdir -p "$bin"
ln -sfn "$src/bin/kef-now" "$bin/kef-now"

# Enabling reloads the service, which is what picks up changes to Service.qml.
omarchy plugin disable fvoska.kef-now >/dev/null 2>&1 || true
omarchy plugin enable fvoska.kef-now

echo "Installed. Open it from the speaker icon in the bar, or: kef-now open"
