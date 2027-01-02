# kef-tools

A knowledgebase and probe toolkit for the (undocumented) KEF speaker
HTTP API. Built around a pair of KEF LSX II LT speakers; the same
protocol reportedly runs on LSX II, LS50 Wireless II, and LS60.

Status: baseline run complete. A baseline run against a real KEF LSX II
LT on firmware 2.1.86 happened on 2026-09-11, verifying most of the
paths this repo cares about (and finding several paths from community
sources that don't exist on this firmware). Verified vs. broken vs.
still-rumored paths are marked in `docs/api/endpoints.md`.

## Quickstart

```bash
# 1. set the speaker IP
cp .env.example .env
# edit .env, set KEF_IP=<your speaker IP>

# 2. install Python deps (one-time)
python3 -m venv .venv
source .venv/bin/activate
pip install -r tools/requirements.txt

# 3. smoke test the speaker is reachable
# response is a JSON array with one scalar-valued envelope, e.g. [{"type":"i32_","i32_":30}]
curl -sS "http://$(grep KEF_IP .env | cut -d= -f2)/api/getData?path=player:volume&roles=value"

# 4. sweep all known paths and write a capture log
python tools/batch_probe.py tools/paths.txt
# → docs/api/captures/probe-<timestamp>.json

# 5. watch a value in real time (try changing it in the KEF Connect app)
python tools/watch.py player:volume
```

## Where to start reading

- **[docs/verification.md](docs/verification.md)** — three curl commands
  to confirm the speaker is reachable. Run these first.
- **[docs/api/overview.md](docs/api/overview.md)** — the protocol primer:
  `getData` / `setData` mechanics, value-type envelope, namespaces.
- **[docs/api/endpoints.md](docs/api/endpoints.md)** — the index of
  every known path with verification status and source.
- **[docs/quirks.md](docs/quirks.md)** — cross-cutting weirdness as we
  find it.
- **[docs/api/events.md](docs/api/events.md)** — the event queue used
  for real-time sync, including that own writes echo back.
- **[apps/macos/](apps/macos/README.md)** — KEF Now, the macOS menu bar
  app (now playing, transport, volume) built on this API.
- **[apps/omarchy/](apps/omarchy/README.md)** — KEF Now as an Omarchy
  shell plugin: bar icon, floating card, and volume hotkeys.
- **[docs/room-tuning.md](docs/room-tuning.md)** — how KEF Now measures a
  room and fits KEF's EQ to it, and the pitfalls.
- **[docs/eq-handoff.md](docs/eq-handoff.md)** — the EQ window and
  calibration: what is done, what is only assumed, what was learned.
- **[docs/eq-test-guide.md](docs/eq-test-guide.md)** — testing them on
  the real speaker, and fixing what turns up.
- **[docs/ideas/os-volume-sync.md](docs/ideas/os-volume-sync.md)** —
  parked idea: make the macOS/Windows volume slider drive the speaker's
  master volume over the network, in sync with the IR remote.
- **[docs/ideas/macos-widget.md](docs/ideas/macos-widget.md)** — parked
  idea: a desktop widget for KEF Now. Spike done 2026-09-15; records what
  was verified (intents run in the app, App Group data path, no refresh
  throttling) and the packaging it needs.

## How to add a new endpoint to the knowledgebase

1. Probe it: `python tools/probe.py <path>`
2. Copy `docs/api/paths/_template.md` → `docs/api/paths/<name>.md`
3. Paste the response into the "Response shape" section
4. Add the row to `docs/api/endpoints.md`
5. If anything was surprising, append to `docs/quirks.md`

## Capturing endpoints from the KEF Connect mobile app

The fastest way to find new endpoints (especially EQ, multi-room, and
advanced features) is to proxy the official app through mitmproxy. See:

- **[docs/capture/mitmproxy-setup.md](docs/capture/mitmproxy-setup.md)** — one-time setup
- **[docs/capture/capture-workflow.md](docs/capture/capture-workflow.md)** — the routine

## Tooling layout

```
tools/
├── kef.py            # tiny client (~50 lines): get_data, set_data, wrap
├── probe.py          # CLI: probe one path
├── batch_probe.py    # CLI: probe every path in a list, save capture log
├── watch.py          # CLI: poll a path, print on change
├── paths.txt         # seed list of known paths, source-tagged
└── requirements.txt
```

These helpers are deliberately small. Once the protocol is verified
end-to-end on firmware 1.6, we'll decide whether to adopt
[pykefcontrol](https://github.com/N0ciple/pykefcontrol) as a dependency
or keep our own thin client.

## Convention: observe first, theorise after

Everything in `docs/` is either **observed** (with a verbatim response
captured) or **rumored / claimed** (came from a community source, not
yet exercised against this speaker). Every claim must say which.
Speculating about *why* the speaker behaves a certain way before doing a
clean reproduction is how folklore gets cemented into docs.

## License

kef-tools, KEF Now included, is free for noncommercial use under the
[PolyForm Noncommercial License 1.0.0](LICENSE). You can use, change and share
it for any noncommercial purpose. Commercial use needs permission:
[filip@voska.tech](mailto:filip@voska.tech).

The source is public, but this is not an open-source licence. Parts made by
others keep their own licences: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
