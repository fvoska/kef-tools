#!/bin/bash
# Builds KEF Now and installs it to /Applications for daily use:
# release build → quit any running copy → copy the bundle → launch it.
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME="KEF Now"
BUILT="build/$APP_NAME.app"
TARGET="${1:-/Applications/$APP_NAME.app}"

./scripts/bundle.sh

# Quit whichever copy is running (build/ or /Applications); ignore "no process".
pkill -f "$APP_NAME.app/Contents/MacOS/$APP_NAME" 2>/dev/null || true
sleep 1

# ditto keeps the bundle's signature and resource forks intact.
rm -rf "$TARGET"
ditto "$BUILT" "$TARGET"

open "$TARGET"
echo "Installed and launched: $TARGET"
