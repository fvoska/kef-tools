#!/usr/bin/env python3
"""Read-only recorder: Roon's raw zone messages, with wall-clock timestamps.

Reuses the Omarchy plugin's Roon helper (SOOD, MOO, WebSocket) and records each
message from the Core unchanged, so what Roon really sends can be compared with
the speaker and Music Assistant (capture-ma-kef.mjs). Sends no transport commands.

Usage: python3 -I capture-roon.py <coreHost[:port]> <seconds> <outFile> <tokenFile>

Registers as its own extension, "KEF Now (capture)": enable it once in Roon →
Settings → Extensions. The pairing token is kept in <tokenFile> (keep it outside
the repo); the helper's keyring store is not used.
"""

import importlib.machinery
import importlib.util
import json
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.path.join(HERE, "..", "..", "..", "apps", "omarchy", "fvoska.kef-now", "bin", "kef-now-roon")


def load_helper():
    loader = importlib.machinery.SourceFileLoader("kef_now_roon", HELPER)
    spec = importlib.util.spec_from_loader("kef_now_roon", loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


def main(argv):
    if len(argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    address, seconds, out_path, token_path = argv[0], float(argv[1]), argv[2], argv[3]
    roon = load_helper()
    out = open(out_path, "w")
    lock = threading.Lock()

    def record(kind, data):
        with lock:
            out.write(json.dumps({"t": int(time.time() * 1000), "src": "roon", "kind": kind, "data": data}) + "\n")
            out.flush()

    def say(text):
        print(time.strftime("%H:%M:%S"), text, flush=True)

    # Its own identity and token file, instead of the Omarchy extension and the keyring.
    roon.EXTENSION = dict(roon.EXTENSION, extension_id="tech.voska.kefnow.capture", display_name="KEF Now (capture)")

    def token_for(core_id):
        try:
            with open(token_path) as f:
                return json.load(f).get(core_id)
        except (OSError, ValueError):
            return None

    def save_token(core_id, core_name, token):
        fd = os.open(token_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump({core_id: token}, f)

    roon.token_for = token_for
    roon.save_token = save_token

    # The helper's events (registered, awaitingApproval, …) go to the recording and the screen.
    def emit(event, **fields):
        if event == "zones":
            return  # processed copies; the raw messages are recorded below
        record("helper", dict(fields, event=event))
        say("roon: %s %s" % (event, json.dumps(fields)[:160]))

    roon.emit = emit

    original_handle = roon.Session.handle

    def handle(self, verb, name, rid, body):
        if verb != "REQUEST":  # pings are not interesting
            shown = body
            if isinstance(body, dict) and "token" in body:
                shown = dict(body, token="<TOKEN>")  # the pairing token never goes into a recording
            record("moo", {"verb": verb, "name": name, "request_id": rid, "body": shown})
            if name in ("Subscribed", "Changed") and isinstance(body, dict):
                for key in ("zones", "zones_added", "zones_changed"):
                    for z in body.get(key) or []:
                        np = z.get("now_playing") or {}
                        title = (np.get("three_line") or {}).get("line1")
                        say("roon %s: %s state=%s seek=%s title=%s" % (
                            key, z.get("display_name"), z.get("state"), np.get("seek_position"), title))
                for key in ("zones_removed",):
                    if body.get(key):
                        say("roon %s: %s" % (key, body[key]))
        return original_handle(self, verb, name, rid, body)

    roon.Session.handle = handle

    endpoint = roon.manual_endpoint(address)
    if endpoint is None:
        print("not an address: %r" % address, file=sys.stderr)
        return 2
    session = roon.Session(endpoint)
    threading.Thread(target=lambda: record("ended", session.run()), daemon=True).start()
    say("recording for %d s into %s" % (seconds, out_path))
    time.sleep(seconds)
    out.close()
    say("done")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
