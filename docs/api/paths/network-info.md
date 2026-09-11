# `network:info`

## Path

`network:info` — the speaker's network status: wired and wireless
interface state, addresses, gateways, DNS, and the setup soft-AP.

## Methods

- `GET /api/getData?path=network:info&roles=value` — read

Read-only as far as we know; no write attempted.

## Query parameters

- `roles=value` — the only role tried

## Response shape

**Observed** (firmware 2.1.86, 2026-09-11, Ethernet cable plugged in,
Wi-Fi not configured):

```json
[{"networkInfo":{"wireless":{"name":"wlan0","wps":{"status":"idle"},"ssid":"","state":"down","credentialsSuspect":false,"connectingStatus":"idle","mac":"84:17:15:0A:5B:80"},"gateways":[{"ip":"192.168.1.1","protocol":"ipv4"},{"ip":"fe80::76ac:b9ff:fe3b:20cc","protocol":"ipv6"},{"ip":"0.0.0.0","protocol":"ipv4"}],"state":"up","wired":{"addresses":[{"dhcp":true,"ip":"192.168.1.22","prefix":24,"scope":"global_","protocol":"ipv4"},{"dhcp":true,"ip":"fdf9:efb7:a7e2:0:8617:15ff:fe0a:62b","prefix":64,"scope":"global_","protocol":"ipv6"},{"dhcp":true,"ip":"fd51:bd65:e742:1bea:8617:15ff:fe0a:62b","prefix":64,"scope":"global_","protocol":"ipv6"},{"ip":"169.254.3.58","prefix":16,"scope":"linkLocal","protocol":"ipv4"}],"name":"eth0","state":"up","connectingStatus":"idle","cableConnected":true,"mac":"84:17:15:0A:06:2B"},"wirelessNetworks":[],"softAp":{"name":"softap","state":"down","aps":[{"addresses":[{"ip":"192.168.255.249","prefix":24,"scope":"global_","protocol":"ipv4"}],"name":"uap0","bssid":"84:17:15:0A:5B:80"}]},"dns":[{"ip":"192.168.1.1","scope":"global_","protocol":"ipv4"}],"airplaneMode":false},"type":"networkInfo"}]
```

Fields of interest:

- `networkInfo.wired.state` — `up` / `down`; `wired.cableConnected` is
  the corroborating bool.
- `networkInfo.wireless.state` — `up` / `down`; `wireless.ssid` is
  empty when Wi-Fi is not configured.
- `networkInfo.state` — overall link state.

## Behaviour

- **Use in KEF Now:** `settings:/kef/play/physicalSource` reports
  `wifi` for every network input, Ethernet included. The app reads this
  path to label the source line "Ethernet" (wired up), "Wi-Fi" (wireless
  up) or "Network" (neither known). Wired wins if both are up — that
  case is **unobserved**; the assumption is that the wired link carries
  traffic.
- **Events:** `POST /api/event/modifyQueue` accepts a subscription to
  this path (observed 2026-09-11). Whether the speaker pushes an update
  when the cable is pulled or Wi-Fi joins is **unverified** — no cable
  test was run. KEF Now re-reads it on every reconnect regardless.
- **Persists across reboot:** n/a — live state.

## Quirks

- None observed.

## Source

- [pykefcontrol](https://github.com/N0ciple/pykefcontrol) lists the
  path; response shape probed directly (see `docs/capture/findings.md`,
  2026-09-11 network-medium entry).

## Last verified

- Firmware: 2.1.86
- Speaker model: KEF LSX II LT
- Date: 2026-09-11
