# mitmproxy Setup for Capturing KEF Connect Traffic

The fastest way to discover endpoints is to record every HTTP call the
official KEF Connect mobile app makes while you exercise its features.
This doc gets mitmproxy intercepting your phone's traffic. The capture
*workflow* (what to do once intercept works) is in `capture-workflow.md`.

## Why mitmproxy here

- KEF Connect → speaker is plain HTTP on port 80, so mitmproxy sees the
  full request and response body **without needing the CA cert
  installed on the phone**. Just proxying is enough.
- KEF Connect → KEF's cloud (firmware checks, account, possibly
  analytics) is HTTPS. The CA cert is needed to intercept *those* — but
  those are secondary for our purposes; the speaker traffic is the prize.

This means the bare-minimum setup is: install mitmproxy, set the phone's
HTTP proxy, capture. The CA install steps below are optional but
recommended (one-time, ~3 minutes).

## Prereqs

- macOS laptop (these instructions assume macOS; mitmproxy works on
  Linux/Windows too)
- Phone and laptop on the same LAN
- KEF Connect installed on the phone
- Homebrew (or download mitmproxy directly from
  https://mitmproxy.org/downloads/)

## Install

```bash
brew install mitmproxy
```

This installs three binaries:

- `mitmproxy` — terminal UI
- `mitmweb` — browser UI (recommended for this)
- `mitmdump` — headless, writes flows to a file

## Start mitmproxy

For interactive discovery, use `mitmweb`:

```bash
mitmweb --listen-port 8080
```

It prints a URL like `http://127.0.0.1:8081/` — open that in a browser.
Flows will appear in real time once the phone is proxied.

For a recorded session that captures to a file (no browser UI):

```bash
mkdir -p docs/capture/flows
mitmdump --listen-port 8080 -w docs/capture/flows/$(date +%Y-%m-%dT%H-%M-%S).flows
```

`.flows` files are mitmproxy's native format — you can replay them with
`mitmproxy -r <file>` later for offline analysis.

## Find your laptop's LAN IP

```bash
ipconfig getifaddr en0     # Wi-Fi on most macs
# fallback if en0 isn't it: try en1, or:
ifconfig | grep "inet " | grep -v 127.0.0.1
```

## Configure the phone proxy

### iOS

1. Settings → Wi-Fi → tap the (i) next to your network
2. Scroll to "HTTP Proxy" → Configure Proxy → Manual
3. Server: `<laptop IP>`, Port: `8080`
4. Leave Authentication off, Save

### Android

1. Settings → Wi-Fi → long-press network → Modify network → Advanced
2. Proxy: Manual
3. Hostname: `<laptop IP>`, Port: `8080`
4. Save

## (Optional) Install the mitmproxy CA cert

Needed only for HTTPS interception (KEF cloud calls). Skip if you only
care about phone-to-speaker traffic.

### iOS

1. With proxy active, open Safari and go to `http://mitm.it`
2. Tap "Apple" → "Allow" → "Close"
3. Settings → General → VPN & Device Management → tap the mitmproxy
   profile → Install (twice)
4. **Important:** Settings → General → About → Certificate Trust
   Settings → enable the mitmproxy cert under "Enable Full Trust For
   Root Certificates"

### Android

1. With proxy active, open Chrome and go to `http://mitm.it`
2. Tap "Android" — downloads `mitmproxy-ca-cert.cer`
3. Settings → Security → Encryption & credentials → Install a certificate
   → CA certificate → install the file
4. Some apps use certificate pinning and will refuse to talk through the
   proxy regardless. KEF Connect's speaker calls go direct over plain
   HTTP, so this isn't an issue for our use case.

## Smoke-test the setup

1. Open the KEF Connect app
2. Tap your speaker, do anything (volume +/-, source change)
3. In `mitmweb` you should see requests to `http://<KEF_IP>/api/getData`
   and `/api/setData` appear within a second

If nothing appears:

- Phone proxy isn't pointed at the right IP/port
- Laptop's firewall is blocking inbound 8080 (System Settings → Network
  → Firewall, or `sudo pfctl` rules)
- Phone and laptop on different VLANs (guest network isolation)

## Cleanup

When done, **turn off the manual proxy on the phone**. Forgetting this
means the phone has no network when it's not on this Wi-Fi (and even on
this Wi-Fi, no traffic flows if you're not running mitmproxy).

Don't commit `.flows` files — they can contain headers, cookies, or
auth tokens. The `.gitignore` already excludes `docs/capture/flows/`.
