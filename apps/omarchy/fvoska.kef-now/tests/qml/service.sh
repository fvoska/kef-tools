#!/usr/bin/env bash
# Runs the plugin's real Service.qml, core, EQ window and bin/kef-now without the shell,
# against a speaker made up on this machine. Needs Node, Qt 6's qmlscene, and
# port 80 on 127.0.0.2 (root, or net.ipv4.ip_unprivileged_port_start=80).
set -eu
# Else Qt writes to the journal when it is built with it (Arch) and there is no terminal.
export QT_FORCE_STDERR_LOGGING=1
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
# qmlscene goes away in newer Qt; its successor is qml.
scene=$(command -v qmlscene6 qml6 || ls /usr/lib/qt6/bin/qmlscene /usr/lib/qt6/bin/qml 2>/dev/null)
scene=${KEF_NOW_QML:-$(head -n 1 <<<"$scene")}
QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software QML_XHR_ALLOW_FILE_READ=1 no_proxy='*' \
  timeout 55 "$scene" -I "$here/stubs" "$tmp/service.qml" >"$tmp/log" 2>&1 &
service=$!

# Then the real bin/kef-now, with a stand-in for omarchy-shell alone.
mkdir "$tmp/bin"
cat >"$tmp/bin/omarchy-shell" <<'SH'
#!/usr/bin/env python3
import json, sys, urllib.request
req = urllib.request.Request("http://127.0.0.2/call", json.dumps(sys.argv[1:]).encode())
print(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=15).read().decode())
SH
chmod +x "$tmp/bin/omarchy-shell"
for _ in $(seq 250); do grep -qE 'READY for commands|FAIL|DONE' "$tmp/log" && break; sleep 0.1; done
commands=0
try() {  # try <name> <exit code> <pattern> <kef-now arguments …>
  local name=$1 want=$2 pattern=$3 out code=0
  shift 3
  out=$(PATH="$tmp/bin:$PATH" "$plugin/bin/kef-now" "$@" 2>&1) || code=$?
  if [ "$code" = "$want" ] && grep -qE -- "$pattern" <<<"$out"; then echo "PASS kef-now $*: $name"
  else echo "FAIL kef-now $*: $name (exit $code): $(head -c 400 <<<"$out")"; commands=1; fi
}
if grep -q 'READY for commands' "$tmp/log"; then
  try "the help needs no shell" 0 '^kef-now: KEF Now from the command line' help
  try "shows the EQ" 0 '^treble ' eq
  try "changes it" 0 '^treble +\+0\.5 dB' eq treble 0.5
  try "for programs" 0 '"treble": 0.5' eq --json
  try "says what cannot be" 1 'treble goes from -3 to 3 dB' eq treble 30
  try "calibrates and tells the result" 0 'Distance to the target \(Harman\)' calibrate
  try "lists the sweeps" 0 'Best' sweeps
  try "saves a profile with a space in its name" 0 'Saved as From the terminal' profile save "From the terminal"
  try "a file in this folder" 0 '7154737_90deg.txt' mic file tests/fixtures/umik-1/7154737_90deg.txt
  try "what does not exist" 1 'no command' dance
  try "a setting" 0 '^7$' config volumeStep 7
fi
wait $service || echo "EXIT $?" >>"$tmp/log"
grep -vE '^$|propagateSizeHints|XDG_RUNTIME_DIR|qmlscene is deprecated|failed: HTTP 500' "$tmp/log" | sed 's/^qml: //' | cut -c1-600 | head -40
grep -q '^qml: DONE 0' "$tmp/log" && [ "$commands" = 0 ]
