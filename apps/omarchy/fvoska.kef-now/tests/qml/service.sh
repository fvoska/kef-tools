#!/usr/bin/env bash
# Runs the plugin's real Service.qml, core and EQ window without the shell,
# against a speaker made up on this machine. Needs Node, Qt 6's qmlscene, and
# port 80 on 127.0.0.2 (root, or net.ipv4.ip_unprivileged_port_start=80).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$here/../.." && pwd)
tmp=$(mktemp -d)
node "$here/service-speaker.js" >"$tmp/speaker.log" 2>&1 & speaker=$!
trap 'kill $speaker 2>/dev/null; rm -rf "$tmp"' EXIT
for _ in $(seq 30); do grep -q ready "$tmp/speaker.log" && break; sleep 0.1; done
cp "$here/service.qml" "$tmp/"
# The plugin as it is, but for one name: Service.qml's command runner has a
# property "exited" next to Process's signal "exited". That works with
# Quickshell's own Process; a stand-in written in QML cannot send the signal then.
mkdir "$tmp/plugin"
for f in "$plugin"/*; do ln -s "$f" "$tmp/plugin/"; done
rm "$tmp/plugin/Service.qml"
sed -E 's/property bool exited/property bool hasExited/; s/if \(exited \&\& outDone\)/if (hasExited \&\& outDone)/; s/\|\| exited\)/|| hasExited)/; s/proc\.exited = true/proc.hasExited = true/' \
  "$plugin/Service.qml" >"$tmp/plugin/Service.qml"
echo 'var host = "127.0.0.2:80"' >"$tmp/config.js"
scene=$(command -v qmlscene6 || ls /usr/lib/qt6/bin/qmlscene 2>/dev/null)
QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QML_XHR_ALLOW_FILE_READ=1 no_proxy='*' \
  timeout 50 "$scene" -I "$here/stubs" "$tmp/service.qml" >"$tmp/log" 2>&1 || echo "EXIT $?" >>"$tmp/log"
grep -vE '^$|propagateSizeHints|XDG_RUNTIME_DIR|qmlscene is deprecated|failed: HTTP 500' "$tmp/log" | sed 's/^qml: //' | cut -c1-600 | head -40
grep -q '^qml: DONE 0' "$tmp/log"
