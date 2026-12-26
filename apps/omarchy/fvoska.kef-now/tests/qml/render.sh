#!/usr/bin/env bash
# Draws the EQ window without the shell: the real EqWindow.qml and core, with
# stand-ins for the shell's modules. Fails on any QML warning. Then scroll.qml:
# real wheel and mouse events.
#   tests/qml/render.sh [folder for the pictures]
# Needs Node and Qt 6's qmlscene (Debian: qmlscene-qt6 and the qml6-module-* it asks for).
set -eu
# Else Qt writes to the journal when it is built with it (Arch) and there is no terminal.
export QT_FORCE_STDERR_LOGGING=1
here=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$here/../.." && pwd)
out=${1:-$(mktemp -d)}
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for theme in dark light; do
  mkdir "$tmp/$theme"
  cp "$here/render.qml" "$here/scroll.qml" "$tmp/$theme/"
  ln -s "$plugin" "$tmp/$theme/plugin"
  ln -s "$plugin/build/kef-core.js" "$tmp/$theme/kef-core.js"
  echo "var out = \"$out\"; var theme = \"$theme\"" >"$tmp/$theme/config.js"
done
node "$here/scenes.js" "$tmp/dark/scenes.js"
cp "$tmp/dark/scenes.js" "$tmp/light/"
# qmlscene goes away in newer Qt; its successor is qml.
scene=$(command -v qmlscene6 qml6 || ls /usr/lib/qt6/bin/qmlscene /usr/lib/qt6/bin/qml 2>/dev/null)
scene=${KEF_NOW_QML:-$(head -n 1 <<<"$scene")}
fail=0
for theme in dark light; do
  (QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QML_XHR_ALLOW_FILE_READ=1 \
    timeout 12 "$scene" -I "$here/stubs" "$tmp/$theme/render.qml" >"$tmp/$theme.log" 2>&1 || echo "EXIT $?" >>"$tmp/$theme.log") &
done
(QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QML_XHR_ALLOW_FILE_READ=1 \
  timeout 12 "$scene" -I "$here/stubs" "$tmp/dark/scroll.qml" >"$tmp/scroll.log" 2>&1 || echo "EXIT $?" >>"$tmp/scroll.log") &
wait
# "QString::arg … """: the Settings window's log hint, asked for before the stand-in has its texts.
for theme in dark light; do
  grep -E '^qml: (SCENE|DONE)' "$tmp/$theme.log" | sed "s/^qml: /$theme: /" || true
  if grep -vE '^qml: (SCENE|DONE)|^$|propagateSizeHints|XDG_RUNTIME_DIR|qmlscene is deprecated|QString::arg: Argument missing: "", ' "$tmp/$theme.log" | head -20 | grep .; then fail=1; fi
  grep -q '^qml: DONE' "$tmp/$theme.log" || fail=1
done
sed -n 's/^qml: \(PASS\|FAIL\)/\1/p' "$tmp/scroll.log"
if ! grep -q '^qml: DONE' "$tmp/scroll.log" || grep -q '^qml: FAIL' "$tmp/scroll.log"; then tail -20 "$tmp/scroll.log"; fail=1; fi
echo "pictures in $out"
exit $fail
