#!/bin/bash
# Quiet fans during calibration: puts the helper that may slow down the PC's
# fans in place, or removes it. Asks for the password once.
#
#   fans.sh install | uninstall
#
# install:   /usr/local/libexec/kef-now-fans (owned by root), a polkit rule for the
#            user at the desk, and the motherboard's fan driver (nct6775) at each start.
# uninstall: removes these three. The driver stays loaded until the next start.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
helper=/usr/local/libexec/kef-now-fans
policy=/usr/share/polkit-1/actions/fvoska.kef-now.fans.policy
modules=/etc/modules-load.d/kef-now-fans.conf

what="${1:-}"
case "$what" in
  install|uninstall) ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

if [[ $EUID -ne 0 ]]; then
  # Without a terminal, sudo cannot ask: the desktop can.
  if [[ -t 0 ]]; then exec sudo -- "$(realpath "$0")" "$what"; else exec pkexec "$(realpath "$0")" "$what"; fi
fi

if [[ $what == uninstall ]]; then
  rm -f -- "$helper" "$policy" "$modules"
  echo "Removed. The fan driver stays loaded until the next start."
  exit 0
fi

if ! modprobe nct6775 2>/dev/null; then
  echo "This PC has no fan chip that the nct6775 driver knows. Nothing was installed." >&2
  exit 1
fi
install -D -o root -g root -m 755 "$here/fvoska.kef-now/bin/kef-now-fans" "$helper"
install -D -o root -g root -m 644 "$here/scripts/kef-now-fans.policy" "$policy"
echo nct6775 | install -D -o root -g root -m 644 /dev/stdin "$modules"

echo "Installed. Fans that can be slowed down:"
"$helper" list
echo
echo "Choose them in KEF Now's EQ window: Calibrate, Quiet fans during calibration."
echo "Automatic fan control may not always come back correctly after a calibration."
echo "To be sure, shut down the computer and turn it on again."
