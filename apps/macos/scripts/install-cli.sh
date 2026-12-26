#!/bin/bash
# Puts the kef-now command on a Mac: the speaker's EQ, profiles and room
# calibration in a terminal, without the app. It links this checkout, so a
# `git pull` updates it. Running it again is safe.
# Needs Node and Python 3.9 or newer (brew install node python).
set -euo pipefail

repo="$(cd "$(dirname "$0")/../../.." && pwd)"
data="${XDG_DATA_HOME:-$HOME/.local/share}/kef-now"
bin="$HOME/.local/bin"

for tool in node python3; do
  command -v "$tool" >/dev/null || { echo "$tool is missing. Install it with: brew install node python" >&2; exit 1; }
done

mkdir -p "$data" "$bin"
# Its own Python packages; the system's stay as they are.
[[ -x $data/python/bin/python3 ]] || python3 -m venv "$data/python"
"$data/python/bin/python3" -m pip install --quiet --disable-pip-version-check numpy sounddevice
ln -sfn "$repo/apps/omarchy/fvoska.kef-now/bin/kef-now" "$bin/kef-now"

echo "Installed: $bin/kef-now"
case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo "Add it to your PATH, then open a new terminal:"
     echo "  echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.zshrc" ;;
esac
echo "Next: kef-now config host 192.168.1.22 (your speaker's address), then kef-now check"
