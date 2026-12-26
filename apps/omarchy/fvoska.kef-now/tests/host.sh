#!/usr/bin/env bash
# kef-now as on a Mac: without the Omarchy shell, through host/kef-now-host.js
# and PortAudio, with a pretend speaker and pretend sound devices. Silent.
# Needs Node, NumPy, and port 80 on 127.0.0.2: it takes that in a network of its
# own (unshare), or run it where net.ipv4.ip_unprivileged_port_start is 80.
set -u
here=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$here/.." && pwd)
if [ -z "${KEF_NOW_IN_NET:-}" ] && [ "$(cat /proc/sys/net/ipv4/ip_unprivileged_port_start 2>/dev/null || echo 1024)" -gt 80 ]; then
  KEF_NOW_IN_NET=1 exec unshare -rn sh -c 'ip link set lo up; exec "$0"' "$here/host.sh"
fi
tmp=$(mktemp -d)
export XDG_CONFIG_HOME="$tmp/config" XDG_STATE_HOME="$tmp/state" XDG_DATA_HOME="$tmp/data" KEF_NOW_HOST=node KEF_NOW_SOUND=portaudio
# Python with the pretend sounddevice: -I (the first argument) would hide it.
printf '#!/bin/sh\nshift\nPYTHONPATH="%s" exec python3 "$@"\n' "$here/host/fake" >"$tmp/python"
chmod +x "$tmp/python"
export KEF_NOW_PYTHON="$tmp/python"
mkdir -p "$tmp/config/kef-now"
echo '{ "host": "127.0.0.2" }' >"$tmp/config/kef-now/settings.json"
echo '{ "sweepSeconds": 1, "eqSettleMs": 50, "sweepTailSeconds": 0.3, "keepRecordings": 0, "leaveSeconds": 0,
  "testLevels": { "desk": [-10], "wall": [-10], "treble": [-3], "bass": ["extra"] } }' >"$tmp/config/kef-now/assumptions.json"
NODE_PATH="$plugin/../node_modules" node "$here/host/speaker.js" >"$tmp/speaker.log" 2>&1 & speaker=$!
trap 'kill $speaker 2>/dev/null; rm -rf "$tmp"' EXIT
for _ in $(seq 50); do grep -q ready "$tmp/speaker.log" && break; sleep 0.1; done

fail=0
has() { python3 -c 'import json,sys,urllib.request as u; s=json.load(u.urlopen("http://127.0.0.2/state")); sys.exit(0 if eval(sys.argv[1]) else 1)' "$1"; }
report() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2: $(tail -c 500 <<<"${out:-}")"; fail=1; fi; }
try() {  # try <name> <exit code> <pattern> <kef-now arguments …>
  local name=$1 want=$2 pattern=$3 code=0
  shift 3
  out=$(timeout 100 "$plugin/bin/kef-now" "$@" 2>&1 </dev/null) || code=$?
  [ "$code" = "$want" ] && grep -qE -- "$pattern" <<<"$out"
  report $? "$name"
}
state() { has "$2"; report $? "$1"; }

try "the help" 0 'Without the Omarchy shell' help
try "shows the EQ" 0 '^treble +0\.0 dB' eq
try "the mic is found by name" 0 '^\* Umik-1' mic
try "and the speaker" 0 '^\* LSX II LT' output
try "says what cannot be" 1 'treble goes from' eq treble 30
try "says what needs the shell" 1 'Not without the Omarchy shell' progress
try "saves a profile" 0 'Saved as Mine' profile save Mine
try "changes the EQ" 0 '^treble +\+1\.0 dB' eq treble 1 wall -3 bass less phase off balance 2
state "all of it holds" 's["eq"]["trebleAmount"] == 1 and s["eq"]["wallMode"] and s["eq"]["balance"] == 2 and not s["eq"]["phaseCorrection"]'
state "and it is on the other input when the command is done" 's["inputs"]["tv"]["trebleAmount"] == 1 and s["inputs"]["tv"]["balance"] == 2'
try "Cinema is remembered" 0 'Cinema +Remembered' profile
try "the saved profile comes back" 0 '^treble +0\.0 dB' profile apply Mine
try "turns the volume up" 0 '' up
state "by the step" 's["volume"] == 32'
try "volume 30" 0 '^30$' volume 30

# Ctrl+C in a calibration, once a test setting is on.
eq_before=$(python3 -c 'import json,urllib.request as u; print(json.dumps(json.load(u.urlopen("http://127.0.0.2/state"))["eq"],sort_keys=True))')
"$plugin/bin/kef-now" calibrate-sub off >/dev/null </dev/null
python3 - "$plugin/bin/kef-now" >"$tmp/stop.log" 2>&1 <<'PY'
import json, os, signal, subprocess, sys, time, urllib.request
state = lambda: json.load(urllib.request.urlopen("http://127.0.0.2/state"))
before = state()["eq"]
# What a shell starts with & ignores Ctrl+C, and so would the command.
heed = lambda: signal.signal(signal.SIGINT, signal.SIG_DFL)
p = subprocess.Popen([sys.argv[1], "calibrate"], stdin=subprocess.DEVNULL, start_new_session=True, preexec_fn=heed)
end = time.time() + 60
while state()["eq"] == before and p.poll() is None and time.time() < end:
    time.sleep(0.05)
changed = state()["eq"] != before
os.killpg(p.pid, signal.SIGINT)
code = p.wait(40)
print("exit", code, "changed", changed)
sys.exit(0 if code == 130 and changed else 1)
PY
code=$? out=$(cat "$tmp/stop.log")
report $code "Ctrl+C stops a calibration that has changed the EQ"
state "your EQ is back when the command ends" "json.dumps(s['eq'],sort_keys=True) == '''$eq_before''' and s['volume'] == 30"

try "measures" 0 'Distance to the target' measure
try "calibrates" 0 'Distance to the target' calibrate
try "the result is there for the next command" 0 'Best' sweeps
try "exports the sweeps" 0 'Exported to .*room.json' sweeps export "$tmp/room.json"
try "deletes them all" 0 'deleted' sweeps delete all
try "they are gone" 1 'ot measured|easure' sweeps
try "imports them again" 0 'Imported from' sweeps import "$tmp/room.json"
try "and there they are" 0 'Best' sweeps
if pgrep -f "$plugin/host/kef-now-host.js" >/dev/null; then report 1 "nothing is left running"; else report 0 "nothing is left running"; fi
[ $fail = 0 ] || tail -60 "$tmp/state/kef-now/kef-now.log" | cut -c1-200
exit $fail
