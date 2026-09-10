#!/usr/bin/env python3
"""Sweep a list of KEF API paths and write a timestamped capture log.

Reads paths one-per-line (lines starting with `#` are comments). For
each path, calls GET /api/getData?path=<path>&roles=value, records
status / body / latency / error.

Output: docs/api/captures/probe-YYYY-MM-DDTHH-MM-SS.json — a list of
entries that can be diffed across runs to spot firmware changes or to
promote rumored endpoints to verified in docs/api/endpoints.md.

Usage:
    python tools/batch_probe.py tools/paths.txt
    python tools/batch_probe.py tools/paths.txt --out /tmp/probe.json
    python tools/batch_probe.py tools/paths.txt --role @all
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path

import requests

from kef import get_data


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = REPO_ROOT / "docs" / "api" / "captures"


def read_paths(path_file: Path) -> list[str]:
    paths = []
    for line in path_file.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # Strip inline comments: "player:volume  # source: pykefcontrol"
        if "#" in line:
            line = line.split("#", 1)[0].strip()
        if line:
            paths.append(line)
    return paths


def probe_one(path: str, role: str) -> dict:
    started = time.monotonic()
    entry = {"path": path, "role": role}
    try:
        body = get_data(path, role=role)
        entry["status"] = 200
        entry["response"] = body
    except requests.HTTPError as e:
        entry["status"] = e.response.status_code
        entry["error"] = e.response.text or str(e)
    except requests.RequestException as e:
        entry["status"] = None
        entry["error"] = str(e)
    entry["latency_ms"] = round((time.monotonic() - started) * 1000, 1)
    return entry


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("paths_file", type=Path, help="File with one path per line")
    ap.add_argument("--role", default="value", help="roles= query param (default: value)")
    ap.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Output JSON file (default: docs/api/captures/probe-<ts>.json)",
    )
    ap.add_argument(
        "--delay-ms",
        type=int,
        default=100,
        help="Politeness delay between requests (default: 100ms)",
    )
    args = ap.parse_args()

    if not args.paths_file.exists():
        print(f"paths file not found: {args.paths_file}", file=sys.stderr)
        return 2

    paths = read_paths(args.paths_file)
    if not paths:
        print("paths file is empty (or only comments)", file=sys.stderr)
        return 2

    ts = dt.datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    out = args.out or (DEFAULT_OUT_DIR / f"probe-{ts}.json")
    out.parent.mkdir(parents=True, exist_ok=True)

    results = []
    for i, p in enumerate(paths, 1):
        print(f"[{i:>3}/{len(paths)}] {p} ... ", end="", flush=True)
        entry = probe_one(p, args.role)
        results.append(entry)
        if entry.get("status") == 200:
            print("ok")
        else:
            print(f"{entry.get('status')} {entry.get('error', '')[:80]}")
        time.sleep(args.delay_ms / 1000)

    out.write_text(
        json.dumps(
            {
                "captured_at": ts,
                "role": args.role,
                "count": len(results),
                "results": results,
            },
            indent=2,
            ensure_ascii=False,
        )
    )
    print(f"\nWrote {out}")

    ok = sum(1 for r in results if r.get("status") == 200)
    print(f"{ok}/{len(results)} paths returned 200")
    return 0


if __name__ == "__main__":
    sys.exit(main())
