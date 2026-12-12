#!/bin/bash
# Builds the release binary and wraps it into build/KEF Now.app (ad-hoc signed).
set -euo pipefail
cd "$(dirname "$0")/.."

swift build -c release --product KefNow

APP="build/KEF Now.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp ".build/release/KefNow" "$APP/Contents/MacOS/KEF Now"
cp "Support/Info.plist" "$APP/Contents/Info.plist"
cp "Support/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
printf 'APPL????' > "$APP/Contents/PkgInfo"
codesign --force --sign - "$APP"

echo "Built: $PWD/$APP"
echo "Run:   open \"$PWD/$APP\""
