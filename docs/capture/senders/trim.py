#!/usr/bin/env python3
"""Keeps the events a recording is about, and removes secrets: for the repo.

Usage: python3 -I trim.py --zone NAME --ma-player ID IN.jsonl OUT.jsonl

Keeps: the speaker's events, Music Assistant events for that player/queue (and
auth), Roon messages trimmed to that zone. Drops the token from Roon's
Registered reply and any MA result payloads (full player and queue lists).
"""
import json
import sys


def main(argv):
    zone = player = None
    files = []
    i = 0
    while i < len(argv):
        if argv[i] == "--zone":
            zone = argv[i + 1]; i += 2
        elif argv[i] == "--ma-player":
            player = argv[i + 1]; i += 2
        else:
            files.append(argv[i]); i += 1
    src, dst = files
    zone_id = None
    kept = 0
    with open(src) as f, open(dst, "w") as out:
        for line in f:
            r = json.loads(line)
            d = r.get("data")
            if r["src"] == "kef":
                pass
            elif r["src"] == "ma":
                if r["kind"] == "event":
                    # Player configuration can hold AirPlay pairing data, and is not playback.
                    if d.get("event") == "player_config_updated":
                        continue
                    oid = d.get("object_id") or (d.get("data") or {}).get("player_id") or (d.get("data") or {}).get("queue_id")
                    if oid != player:
                        continue
                elif r["kind"] == "result":
                    continue
            elif r["src"] == "roon" and r["kind"] == "moo":
                body = d.get("body")
                if isinstance(body, dict):
                    if "token" in body:
                        body["token"] = "<TOKEN>"
                    for key in ("zones", "zones_added", "zones_changed"):
                        if key in body:
                            body[key] = [z for z in body[key] if z.get("display_name") == zone]
                            for z in body[key]:
                                zone_id = z.get("zone_id", zone_id)
                    if "zones_seek_changed" in body:
                        body["zones_seek_changed"] = [s for s in body["zones_seek_changed"] if s.get("zone_id") == zone_id]
                    if not any(body.get(k) for k in body) and d.get("name") == "Changed":
                        continue
            out.write(json.dumps(r) + "\n")
            kept += 1
    print("kept %d records in %s" % (kept, dst))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
