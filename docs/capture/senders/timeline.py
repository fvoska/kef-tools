#!/usr/bin/env python3
"""One timeline from the recorders and the KEF Now log, in time order.

Usage: python3 -I timeline.py [--zone NAME] [--ma-player ID] [--all-seek] FILE...

FILE: capture-roon.py / capture-ma-kef.mjs output (.jsonl), or KEF Now's
kef-now.log (lines "YYYY-MM-DD HH:MM:SS.mmm level text"). Only the window the
.jsonl files cover is shown from the log. Roon seek updates and the speaker's
playTime come every second: they are counted, not printed, unless --all-seek.
"""

import datetime
import json
import sys


def ms(t):
    return datetime.datetime.fromtimestamp(t / 1000).strftime("%H:%M:%S.%f")[:-3]


def roon_lines(rec, zone_name, all_seek, counters):
    d = rec["data"]
    if rec["kind"] != "moo":
        return [("roon", "%s %s" % (rec["kind"], json.dumps(d)[:200]))]
    body = d.get("body") or {}
    out = []
    if not isinstance(body, dict):
        return out
    for key in ("zones", "zones_added", "zones_changed"):
        for z in body.get(key) or []:
            if zone_name and z.get("display_name") != zone_name:
                continue
            np = z.get("now_playing") or {}
            title = (np.get("three_line") or {}).get("line1")
            out.append(("roon", "%s %s: state=%s seek=%s play=%s pause=%s title=%s" % (
                d["name"] + "/" + key, z.get("display_name"), z.get("state"), np.get("seek_position"),
                z.get("is_play_allowed"), z.get("is_pause_allowed"), title)))
    for s in body.get("zones_seek_changed") or []:
        counters["roon seek"] = counters.get("roon seek", 0) + 1
        if all_seek:
            out.append(("roon", "seek %s %s" % (s.get("zone_id", "")[:12], s.get("seek_position"))))
    if body.get("zones_removed"):
        out.append(("roon", "zones_removed %s" % body["zones_removed"]))
    return out


def kef_lines(rec, counters):
    d = rec["data"]
    if rec["kind"] == "initial":
        return [("kef", "initial %s = %s" % (d["path"], json.dumps(d["value"])[:150]))]
    if rec["kind"] != "event":
        return [("kef", "%s %s" % (rec["kind"], str(d)[:200]))]
    path = d.get("path")
    v = d.get("itemValue") or {}
    if path == "player:player/data/playTime":
        counters["kef playTime"] = counters.get("kef playTime", 0) + 1
        return []
    if path == "player:player/data":
        tr = v.get("trackRoles") or {}
        md = (tr.get("mediaData") or {}).get("metaData") or {}
        return [("kef", "player/data state=%s title=%s artist=%s service=%s controls=%s icon=%s" % (
            v.get("state"), tr.get("title"), md.get("artist"), md.get("serviceID"),
            json.dumps(v.get("controls")) if v.get("controls") else None, "yes" if tr.get("icon") else "no"))]
    return [("kef", "%s = %s" % (path, json.dumps(v)[:120]))]


def ma_lines(rec, player, counters):
    d = rec["data"]
    if rec["kind"] != "event":
        return [("ma", "%s %s" % (rec["kind"], json.dumps(d)[:160]))] if rec["kind"] in ("auth", "error", "closed") else []
    ev = d.get("event", "")
    data = d.get("data") or {}
    oid = d.get("object_id") or data.get("player_id") or data.get("queue_id")
    if player and oid and oid != player:
        return []
    if ev == "queue_time_updated":
        counters["ma queue_time"] = counters.get("ma queue_time", 0) + 1
        return []
    if ev.startswith("player_"):
        cm = data.get("current_media") or {}
        return [("ma", "%s %s playback_state=%s state=%s media=%s" % (
            ev, oid, data.get("playback_state"), data.get("state"), cm.get("title")))]
    if ev.startswith("queue_"):
        item = data.get("current_item") or {}
        return [("ma", "%s %s state=%s item=%s index=%s elapsed=%s" % (
            ev, oid, data.get("state"), item.get("name"), data.get("current_index"), data.get("elapsed_time")))]
    return []


def main(argv):
    zone = player = None
    all_seek = False
    files = []
    i = 0
    while i < len(argv):
        if argv[i] == "--zone":
            zone = argv[i + 1]; i += 2
        elif argv[i] == "--ma-player":
            player = argv[i + 1]; i += 2
        elif argv[i] == "--all-seek":
            all_seek = True; i += 1
        else:
            files.append(argv[i]); i += 1
    rows = []
    counters = {}
    logs = []
    for f in files:
        if not f.endswith(".jsonl"):
            logs.append(f)
            continue
        for line in open(f):
            rec = json.loads(line)
            src = rec["src"]
            lines = (roon_lines(rec, zone, all_seek, counters) if src == "roon"
                     else kef_lines(rec, counters) if src == "kef"
                     else ma_lines(rec, player, counters))
            rows += [(rec["t"], s, text) for s, text in lines]
    if rows and logs:
        start, end = min(r[0] for r in rows), max(r[0] for r in rows)
        for f in logs:
            for line in open(f):
                try:
                    t = datetime.datetime.strptime(line[:23], "%Y-%m-%d %H:%M:%S.%f").timestamp() * 1000
                except ValueError:
                    continue
                if start <= t <= end:
                    rows.append((t, "app", line[24:].rstrip()))
    for t, src, text in sorted(rows, key=lambda r: r[0]):
        print("%s %-4s %s" % (ms(t), src, text))
    print("counted, not shown: %s" % counters)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
