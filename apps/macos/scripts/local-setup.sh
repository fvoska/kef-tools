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

# The bundle is ad-hoc signed, so every build has a new code directory hash and macOS
# treats it as a different app: the Accessibility grant given to the last build no longer
# applies, and the record left behind can stop the new copy from asking again. Clear it, so
# ticking "Volume keys on the keyboard" raises a fresh prompt.
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$BUILT/Contents/Info.plist")"
tccutil reset Accessibility "$BUNDLE_ID" >/dev/null 2>&1 || true
echo "Cleared the Accessibility permission for $BUNDLE_ID; grant it again in Settings → Volume."

# ditto keeps the bundle's signature and resource forks intact.
rm -rf "$TARGET"
ditto "$BUILT" "$TARGET"

open "$TARGET"
echo "Installed and launched: $TARGET"
