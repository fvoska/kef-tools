#!/usr/bin/env python3
"""Poll a KEF API path and print whenever the value changes.

Useful for observing what the wire format looks like in real time. Leave
this running, then change the value from the KEF Connect app and watch
the speaker's actual response shape stream by.

Usage:
    python tools/watch.py player:volume               # default 0.5s interval
    python tools/watch.py player:volume 1.0
    python tools/watch.py settings:/kef/play/physical/source 0.3
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time

import requests

from kef import get_data


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("path", help="KEF API path, e.g. player:volume")
    ap.add_argument(
        "interval",
        nargs="?",
        type=float,
        default=0.5,
        help="Polling interval in seconds (default: 0.5)",
    )
    ap.add_argument("--role", default="value")
    args = ap.parse_args()

    print(f"Watching {args.path} every {args.interval}s. Ctrl+C to stop.")
    last_repr: str | None = None
    while True:
        try:
            body = get_data(args.path, role=args.role)
            repr_ = json.dumps(body, ensure_ascii=False, sort_keys=True)
        except requests.RequestException as e:
            repr_ = f"ERROR: {e}"
        except KeyboardInterrupt:
            return 0

        if repr_ != last_repr:
            stamp = dt.datetime.now().strftime("%H:%M:%S")
            print(f"[{stamp}] {repr_}")
            last_repr = repr_
        try:
            time.sleep(args.interval)
        except KeyboardInterrupt:
            return 0


if __name__ == "__main__":
    sys.exit(main())
