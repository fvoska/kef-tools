#!/usr/bin/env bash
# Plays and records real sweeps with bin/kef-now-measure through PipeWire,
# with virtual devices in place of the speaker and the mic. Runs its own
# PipeWire in a private folder, so it is silent and touches nothing of the
# session's. Needs pipewire, wireplumber, dbus and NumPy. Not run in CI.
# From the repo root: apps/omarchy/fvoska.kef-now/tests/measure-loopback.sh
set -u
plugin=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
export XDG_RUNTIME_DIR="$tmp/run" XDG_CONFIG_HOME="$tmp/config" XDG_STATE_HOME="$tmp/state" HOME="$tmp"
export PIPEWIRE_RUNTIME_DIR="$tmp/run"
mkdir -p "$tmp/run" "$tmp/config/kef-now" "$tmp/state"
chmod 700 "$tmp/run"
# Short sweeps, through the user's override file.
echo '{ "sweepSeconds": 2 }' >"$tmp/config/kef-now/assumptions.json"
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null; done; wait 2>/dev/null; rm -rf "$tmp"; }
trap cleanup EXIT

if [ -z "${KEF_NOW_LOOPBACK:-}" ]; then
  KEF_NOW_LOOPBACK=1 dbus-run-session -- "$0" "$@"
  exit $?
fi

pipewire >"$tmp/pipewire.log" 2>&1 & pids+=($!)
for _ in $(seq 50); do pw-cli info 0 >/dev/null 2>&1 && break; sleep 0.1; done
# Only what connects streams, never the real sound devices: those are the
# session's. WirePlumber 0.4 by its policy part alone, 0.5 by its profile.
mkdir -p "$tmp/config/wireplumber/wireplumber.conf.d"
cat >"$tmp/config/wireplumber/wireplumber.conf.d/no-hardware.conf" <<'CONF'
wireplumber.profiles = { main = { hardware.audio = disabled hardware.bluetooth = disabled hardware.video-capture = disabled } }
CONF
policy=()
[ -f /usr/share/wireplumber/policy.conf ] && policy=(-c policy.conf)   # WirePlumber 0.4
wireplumber "${policy[@]}" >"$tmp/wireplumber.log" 2>&1 & pids+=($!)
sleep 1

virtual() {
  pw-cli create-node adapter "{ factory.name=support.null-audio-sink node.name=$1 node.description=\"$2\" media.class=$3 object.linger=true audio.position=$4 adapter.auto-port-config={ mode=dsp monitor=true position=preserve } }" >/dev/null
}
virtual alsa_output.usb-KEF_LSX_II_LT "KEF LSX II LT" Audio/Sink "[ FL FR ]"
virtual alsa_input.usb-miniDSP_Umik-1 "Umik-1  Gain: 18dB" Audio/Source/Virtual "[ MONO ]"
for _ in $(seq 50); do
  pw-link alsa_output.usb-KEF_LSX_II_LT:monitor_FL alsa_input.usb-miniDSP_Umik-1:input_MONO 2>/dev/null && break
  sleep 0.1
done

m() { python3 -I "$plugin/bin/kef-now-measure" "$@"; }
fail=0
expect() {  # expect <name> <python condition on r> <json>
  if python3 -c 'import json,sys; r=json.loads(sys.argv[1]); sys.exit(0 if eval(sys.argv[2]) else 1)' "$3" "$2" 2>/dev/null; then
    echo "PASS $1"
  else
    echo "FAIL $1: $(printf '%s' "$3" | cut -c1-400)"; fail=1
  fi
}
dev=$(m devices)
expect "the mic and the speaker are found by name" '[d["label"][:6] for d in r["sources"] if d["match"]] == ["Umik-1"] and len([d for d in r["sinks"] if d["match"]]) == 1' "$dev"
io=(--source alsa_input.usb-miniDSP_Umik-1 --sink alsa_output.usb-KEF_LSX_II_LT)
left=$(m sweep "${io[@]}" --channel left --level -30 --label left)
expect "the left channel comes back flat" 'r["ok"] and max(abs(x) for x in r["db"][10:235]) < 0.2' "$left"
expect "at the level asked for" 'abs(r["peakDb"] + 30) < 0.5' "$left"
lines=$(m sweep "${io[@]}" --level -30 --live --label live)
expect "the curve comes in parts while the sweep plays" 'len(r) > 15 and len(sum((x["live"] for x in r[:-1]), [])) == 240 and r[-1]["ok"]' "[$(printf '%s' "$lines" | paste -sd,)]"
expect "and is close to the final one" 'max(abs(x) for x in sum((x["live"] for x in r[:-1]), [])[40:225]) < 1.5' "[$(printf '%s' "$lines" | paste -sd,)]"
expect "the kept recording gives the same" 'r["ok"] and max(abs(x) for x in r["db"][10:235]) < 0.2' "$(m analyze "$tmp"/state/kef-now/sweeps/*left.wav)"
cal="$plugin/tests/fixtures/umik-1/7154737_90deg.txt"
minus=$(python3 - "$cal" <<'PY'
import math, sys
p = [tuple(map(float, l.split())) for l in open(sys.argv[1]) if l[0].isdigit()]
f = [20 * 2 ** (i / 24) for i in range(240)]
print([round(-min(p, key=lambda x: abs(math.log(x[0] / hz)))[1], 2) for hz in f])
PY
)
expect "the owner's 90 degree file is taken off, at every frequency" "r['ok'] and max(abs(x - y) for x, y in list(zip(r['db'], $minus))[10:235]) < 0.3" "$(m sweep "${io[@]}" --level -30 --cal "$cal")"
expect "the right channel is not wired: nothing heard" 'r.get("error") in ("silent", "notHeard")' "$(m sweep "${io[@]}" --channel right --level -30)"
expect "never louder than the limit" 'abs(r["peakDb"] + 12) < 0.5' "$(m sweep "${io[@]}" --level 0 --label loud)"
expect "an output that is gone is not replaced by another" 'r.get("error") == "noDevice"' "$(m sweep --source alsa_input.usb-miniDSP_Umik-1 --sink nope)"

# As on a real desktop: something else plays, a volume is low or muted.
pw-play --target alsa_output.usb-KEF_LSX_II_LT "$(ls "$tmp"/state/kef-now/sweeps/*left.wav)" & other=$!
sleep 0.7
expect "another sound on the output is noticed and named" 'r.get("error") == "playing" and "pw-play" in r["text"]' "$(m sweep "${io[@]}" --level -30)"
kill $other 2>/dev/null; wait $other 2>/dev/null; sleep 0.3
sink=$(pw-cli info alsa_output.usb-KEF_LSX_II_LT | sed -n 's/^\tid: //p')
pw-cli set-param "$sink" Props '{ mute: true }' >/dev/null
expect "a muted output is noticed" 'r.get("error") == "pcMuted"' "$(m sweep "${io[@]}" --level -30)"
pw-cli set-param "$sink" Props '{ mute: false, channelVolumes: [ 0.064, 0.064 ] }' >/dev/null
expect "a low output volume is reported with the sweep" 'r["ok"] and abs(r["outputDb"] + 23.9) < 0.2' "$(m sweep "${io[@]}" --level -30)"
pw-cli set-param "$sink" Props '{ channelVolumes: [ 1.0, 1.0 ] }' >/dev/null

# A real filter in front of the speaker, as an EQ made with PipeWire itself.
cat >"$tmp/eq.conf" <<'CONF'
context.modules = [
  { name = libpipewire-module-protocol-native } { name = libpipewire-module-client-node } { name = libpipewire-module-adapter }
  { name = libpipewire-module-filter-chain args = {
      node.description = "My EQ" media.name = "My EQ"
      filter.graph = { nodes = [ { type = builtin name = eq label = bq_highshelf control = { Freq = 1000 Q = 0.7 Gain = 12 } } ] }
      audio.channels = 2 audio.position = [ FL FR ]
      capture.props = { node.name = "effect_input.eq" media.class = Audio/Sink }
      playback.props = { node.name = "effect_output.eq" target.object = "alsa_output.usb-KEF_LSX_II_LT" } } } ]
context.spa-libs = { audio.convert.* = audioconvert/libspa-audioconvert support.* = support/libspa-support }
CONF
pipewire -c "$tmp/eq.conf" >"$tmp/eq.log" 2>&1 & eq=$!
for _ in $(seq 30); do pw-link -l | grep -q effect_output && break; sleep 0.1; done
expect "a filter on the way to the speaker is noticed and named" 'next(d for d in r["sinks"] if "KEF" in d["name"])["filters"] == ["My EQ"]' "$(m devices)"
expect "and the sweep goes around it" 'r["ok"] and max(abs(x) for x in r["db"][10:235]) < 0.2' "$(m sweep "${io[@]}" --level -30)"
kill $eq 2>/dev/null; wait $eq 2>/dev/null

# Stopping the helper stops the sound.
python3 -I "$plugin/bin/kef-now-measure" sweep "${io[@]}" >/dev/null & p=$!
sleep 2; kill -TERM $p; wait $p 2>/dev/null; sleep 0.3
if pgrep -f "^pw-(play|record) .*(KEF_LSX|Umik)" >/dev/null; then echo "FAIL a stopped sweep still plays"; fail=1; else echo "PASS a stopped sweep is silent"; fi
exit $fail
