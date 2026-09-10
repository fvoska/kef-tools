# Capture Workflow: From KEF Connect Feature → Documented Endpoint

`mitmproxy-setup.md` got you intercepting the phone's traffic. This doc
is the routine for turning a capture session into new entries in
`docs/api/endpoints.md` and `docs/api/paths/`.

## The loop

```
pick a feature  →  capture in isolation  →  diff against known
       ↑                                            ↓
       └────────────  document new paths  ←────────┘
```

## One feature at a time

The temptation is to open the app and hit everything. Don't. Capture is
much easier to analyse when each `.flows` file corresponds to **exactly
one** feature exercised end-to-end. Suggested order:

1. Static info: device name, model, firmware (just open the speaker
   detail screen)
2. Volume up / down / set
3. Mute on / off
4. Source switching (Wi-Fi → Bluetooth → Optical → Coax → …)
5. Standby / wake
6. Auto-standby timer change
7. EQ: bass trim, treble trim
8. EQ: desk mode toggle and level
9. EQ: wall mode toggle and level
10. EQ: phase correction
11. EQ: sub out, LFE mode, HP mode
12. Speaker pair / unpair
13. Maximum volume cap
14. Firmware update screen (do NOT actually update — just open the screen)
15. Multi-room / group (if you have two pairs of speakers)

Capture each into its own flow file:

```bash
mitmdump --listen-port 8080 -w docs/capture/flows/02-volume.flows
# ...exercise volume up/down/set in the app...
# Ctrl+C to stop
```

## Per-session analysis

After capturing one feature:

1. **List unique paths touched:**
   ```bash
   mitmdump -r docs/capture/flows/02-volume.flows -n -s /dev/stdin <<'PY' 2>&1 | sort -u
   from mitmproxy import http
   def response(flow: http.HTTPFlow):
       if "api/getData" in flow.request.path or "api/setData" in flow.request.path:
           print(flow.request.url)
   PY
   ```
   (or just inspect in `mitmweb` and read the URLs)

2. **Filter to `<KEF_IP>` only** so you don't get distracted by KEF cloud
   or analytics traffic.

3. **For each unique path:**
   - Already in `docs/api/endpoints.md`? Move on (but verify the wire
     format matches; mark "verified" if it does).
   - New? Capture: request method, full URL, headers (specifically
     `Content-Type`), request body, response body, response headers.
     Copy this raw into `findings.md` under today's heading.

4. **Promote significant findings:** when a new path looks important
   (writable, multi-step, or part of EQ), copy `_template.md` to a new
   per-path card and fill it in.

## Sanity checks

- **Does the app fall back when proxied?** Some apps detect a proxy and
  disable features. Verify the app behaves normally with proxy on (e.g.
  can you still control volume?).
- **Are there WebSocket / SSE channels?** mitmproxy shows WebSocket
  upgrade requests separately. KEF Connect may use one for state push;
  document it if so (push channel discovery is huge for building apps).
- **Two-way state sync:** does the app *poll* (frequent gets) or *push*
  (sees-state-immediately when you change it via curl)? Run watch.py
  against a known path, change it via curl, see how long the app takes
  to react.

## After every session

1. Save the `.flows` file with a meaningful name (already done by the
   per-feature filename above).
2. Add a section to `findings.md` summarising what was learned.
3. Update `docs/api/endpoints.md` — promote rumored → verified, add new
   rows.
4. Commit. Don't commit `.flows` (already gitignored), but do commit the
   doc changes.

## Replay a session offline

`.flows` files are reproducible offline:

```bash
mitmproxy -r docs/capture/flows/02-volume.flows   # interactive
mitmdump -r docs/capture/flows/02-volume.flows    # dump to terminal
```

Use this to re-examine an old capture when a new question comes up
(e.g. "did the app ever request `roles=@all`?") without redoing the
capture.
