#!/usr/bin/env bash
# Runs build/kef-core.js inside Quickshell's JS engine. Not run in CI (no Quickshell there).
# From the repo root: make omarchy-test-shell
set -u
plugin=$(cd "$(dirname "$0")/.." && pwd)

# Quickshell cannot import a script from a parent folder, so run a copy of the
# test next to a link to the bundle.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$plugin/tests/rx-shell.qml" "$tmp/"
ln -s "$plugin/build/kef-core.js" "$tmp/kef-core.js"

out=$(timeout 10 quickshell -p "$tmp/rx-shell.qml" 2>&1 | sed 's/\x1b\[[0-9;]*m//g')
printf '%s\n' "$out" | grep -E 'qml: (PASS|FAIL)' | sed 's/^.*qml: //'

pass=$(printf '%s\n' "$out" | grep -c 'qml: PASS')
warn=$(printf '%s\n' "$out" | grep 'usedbeforedeclared')
echo "rx-shell: $pass PASS"
if [ -n "$warn" ]; then
  echo "rx-shell: FAILED, usedbeforedeclared warnings (first 5):"
  printf '%s\n' "$warn" | head -5
  exit 1
fi
if printf '%s\n' "$out" | grep -q 'qml: FAIL' || [ "$pass" -lt 6 ]; then
  echo "rx-shell: FAILED"
  printf '%s\n' "$out" | tail -15
  exit 1
fi
