# Connectivity Smoke Test

Three curl commands. Run them in order. If all three return JSON, the
speaker is reachable and the API is responding. Any failure here means
nothing else in this repo will work, so don't skip ahead.

## Prereqs

- Speaker is powered on, connected to your LAN
- You know its IP address (set up a DHCP reservation in your router if
  you haven't already — the IP will be referenced from every script)
- You're on the same LAN
- `curl` is installed (macOS has it preinstalled)

```bash
export KEF_IP=192.168.x.x   # replace with your speaker's IP
```

## Test 1 — speaker is alive and on the right firmware path

```bash
curl -sS "http://$KEF_IP/api/getData?path=settings:/kef/host/speakerStatus&roles=value"
```

**Expected:** A JSON response containing speaker status. The exact shape
is the first thing we'll capture and document — paste the response into
`docs/api/paths/settings-kef-host-speakerStatus.md` (copy from
`_template.md`) and note the firmware version it reports.

**If this fails:** see "Failure modes" below.

## Test 2 — identity

```bash
curl -sS "http://$KEF_IP/api/getData?path=settings:/deviceName&roles=value"
```

**Expected:** A JSON envelope containing the speaker's name (the name
shown in the KEF Connect app and in AirPlay browser).

This test confirms the `settings:` namespace works and that we can read
a string-typed value.

## Test 3 — player surface

```bash
curl -sS "http://$KEF_IP/api/getData?path=player:volume&roles=value"
```

**Expected:** A JSON envelope containing the current volume (an `i32_`
value, 0–100).

This test confirms the `player:` namespace works and that we can read an
int-typed value.

## What good output looks like

All three return HTTP 200 with a JSON body that parses cleanly. Pretty-
print to inspect:

```bash
curl -sS "http://$KEF_IP/api/getData?path=player:volume&roles=value" | python3 -m json.tool
```

If the JSON parses, you're ready to move on to `tools/probe.py` for
structured probing and `tools/batch_probe.py` for the baseline sweep.

## Failure modes

| Symptom                                | Likely cause                                                     | What to do                                                                                                                |
| -------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `curl: (7) Failed to connect`          | Wrong IP, speaker offline, or you're on a different LAN/VLAN     | Confirm IP in KEF Connect app → Settings → Speakers. Try `ping $KEF_IP`. Check VLAN/guest network isolation.              |
| `curl: (28) timed out`                 | Speaker is responding to ping but not HTTP, or firewall in path  | Check no host firewall is blocking outbound to port 80. Reboot the speaker (hold the standby button ~10s).                |
| HTTP 404                                | Path doesn't exist on this firmware                              | Try the next test. If all three 404, the API surface has changed; capture KEF Connect app traffic via mitmproxy.          |
| HTTP 400                                | Malformed query                                                  | Check the path string didn't get mangled by shell quoting. Try `curl -G --data-urlencode "path=..."` instead.             |
| HTTP 200, empty body                    | Path exists but role isn't applicable                            | Try `roles=@all` instead of `roles=value`. Document the difference.                                                       |
| HTTP 200, body is not JSON              | A surprise — the API is supposed to return JSON                  | Capture verbatim, log in `docs/quirks.md`, screenshot the response. This is high-signal weirdness.                        |
| Connection works, but only over wifi    | Speaker is on a separate "IoT" network                           | Either move it, or set up cross-VLAN routing for port 80 to the speaker. Tedious but documented per-router online.        |

Whatever the failure is, capture it verbatim and add to `docs/quirks.md`
under "First-contact failures". Negative observations are signal —
"Test 2 hangs forever on this firmware" tells future-you to skip it.
