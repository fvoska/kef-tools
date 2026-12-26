#!/bin/bash
# Link the plugin into Omarchy's plugin folder, enable it (bar widget and
# service), put the kef-now helpers on PATH, make the Settings and EQ windows
# float (hypr/windows.lua), and optionally hand the keyboard's volume keys to the
# speaker. Re-running is safe; a link means edits in this
# repo reach the shell as soon as they are saved.
#
#   install.sh [--volume-keys | --no-volume-keys]
#
# Volume keys: asks when run in a terminal; without one and without a flag,
# leaves the bindings as they are.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=hypr-block.sh
source "$here/scripts/hypr-block.sh"

src="$here/fvoska.kef-now"
dest="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins/fvoska.kef-now"
bin="$HOME/.local/bin"

volume_keys=""
for arg in "$@"; do
  case "$arg" in
    --volume-keys) volume_keys=yes ;;
    --no-volume-keys) volume_keys=no ;;
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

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

# Settings moved from ~/.local/state/kef-now to ~/.config/kef-now; carry them over.
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/kef-now"
old_dir="${XDG_STATE_HOME:-$HOME/.local/state}/kef-now"
if [[ -f $old_dir/settings.json && ! -e $config_dir/settings.json ]]; then
  mkdir -p "$config_dir"
  mv -- "$old_dir/settings.json" "$config_dir/settings.json"
  rmdir -- "$old_dir" 2>/dev/null || true
  echo "Settings moved to $config_dir/settings.json."
fi

mkdir -p "$bin"
ln -sfn "$src/bin/kef-now" "$bin/kef-now"
ln -sfn "$src/bin/kef-now-measure" "$bin/kef-now-measure"

omarchy plugin enable fvoska.kef-now

if [[ -z $volume_keys && -t 0 && -t 1 ]]; then
  if hypr_block_present; then
    volume_keys=yes   # chosen on an earlier install
  else
    read -r -p "Use the keyboard's volume keys for the KEF speaker? [Y/n] " answer
    if [[ ${answer:-y} =~ ^[Yy] ]]; then volume_keys=yes; else volume_keys=no; fi
  fi
fi

case "$volume_keys" in
  yes) hypr_block_add ;;
  no) hypr_block_remove ;;
  *)
    if hypr_block_present; then
      echo "Volume keys: left as they are (handed to the speaker)."
    else
      echo "Volume keys: not changed. Run with --volume-keys to hand them to the speaker."
    fi
    ;;
esac

# The Settings and EQ windows float: always, whatever the volume keys answer.
hypr_windows_add

python3 -I -c 'import numpy' 2>/dev/null \
  || echo "Room calibration needs NumPy: sudo pacman -S python-numpy (everything else works without it)."

echo "Installed. Open it from the speaker icon in the bar, or: kef-now open"
echo "After an update, run 'omarchy restart shell': the shell caches the service's code."
