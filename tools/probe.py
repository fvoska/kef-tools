#!/usr/bin/env python3
"""Probe a single KEF API path and print the response.

Usage:
    python tools/probe.py <path> [--role <role>] [--raw]

Examples:
    python tools/probe.py player:volume
    python tools/probe.py settings:/deviceName
    python tools/probe.py player:volume --role @all
"""

from __future__ import annotations

import argparse
import json
import sys

import requests

from kef import get_data


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("path", help="KEF API path, e.g. player:volume")
    ap.add_argument(
        "--role",
        default="value",
        help="roles= query param (default: value). Try @all to see full record.",
    )
    ap.add_argument(
        "--raw",
        action="store_true",
        help="Print response body verbatim instead of pretty-printing JSON.",
    )
    args = ap.parse_args()

    try:
        body = get_data(args.path, role=args.role)
    except requests.HTTPError as e:
        print(f"HTTP {e.response.status_code} from {e.request.url}", file=sys.stderr)
        if e.response.text:
            print(e.response.text, file=sys.stderr)
        return 2
    except requests.RequestException as e:
        print(f"Request failed: {e}", file=sys.stderr)
        return 3

    if args.raw:
        print(body)
    else:
        print(json.dumps(body, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
