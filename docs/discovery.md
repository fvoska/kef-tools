# Finding Your Speaker on the LAN

> Reference doc for fresh setups. If you already know the IP and have a
> DHCP reservation, you don't need this — go straight to
> `verification.md`.

## Option 1 — KEF Connect app (easiest)

1. Open the KEF Connect mobile app
2. Tap the speaker → Settings → "Speaker network info" (or similar; the
   menu label drifts between firmware versions)
3. Note the IP address shown

## Option 2 — mDNS / Bonjour

KEF speakers advertise themselves over Bonjour. On macOS:

```bash
dns-sd -B _airplay._tcp.        # browse AirPlay-advertising devices
dns-sd -B _raop._tcp.           # RAOP / AirPlay audio receivers
```

Press Ctrl+C once you see your speaker. To resolve to an IP:

```bash
dns-sd -L "<name from above>" _airplay._tcp.
```

On Linux (`avahi-utils`):

```bash
avahi-browse -art _airplay._tcp
```

## Option 3 — Router DHCP table

Log into your router's admin UI and look for a hostname containing
`KEF`, `LSX`, or the speaker's serial number. Note the IP and **set a
DHCP reservation** so the IP doesn't drift after a reboot.

## Option 4 — ARP scan (last resort)

```bash
# install arp-scan first: brew install arp-scan
sudo arp-scan --localnet | grep -i kef
```

Match by MAC OUI — KEF's vendor prefixes show up in the result. If the
KEF Connect app has talked to the speaker recently from this laptop, the
speaker may also be in `arp -a`.

## After you have the IP

1. Set a DHCP reservation in your router for the speaker's MAC. The
   speaker is going to be addressed by IP from every script in `tools/`,
   so an unstable IP means everything breaks at random.
2. Put the IP in `.env`:
   ```bash
   echo "KEF_IP=192.168.x.x" >> .env
   ```
3. Run `docs/verification.md`.

## Hostname pattern (claimed, not yet verified)

KEF speakers reportedly use hostnames like `KEF-LSX-<last 6 of MAC>` or
similar. When verified against the real speaker, document the exact
pattern here so future setups can `curl http://KEF-LSX-XXXXXX.local/...`
without needing to find the IP at all.

## Observed Bonjour services (LSX II LT, firmware 2.1.86, 2026-09-11)

```bash
dns-sd -B _airplay._tcp
```

shows the speaker as "KEF LSX II LT". The same speaker also advertises:

- `_airplay._tcp` — "KEF LSX II LT"
- `_raop._tcp` — `8417150A062B@KEF LSX II LT`
- `_googlecast._tcp` — `LSX-II-LT-0c1f...`
- `_http._tcp` — "KEF LSX II LT"
- `_spotify-connect._tcp` — `lsxlite-7df0cf7d-...`

`dns-sd -L "KEF LSX II LT" _airplay._tcp` resolves to host
`lsxlite-8417150a062b.local.`, port 7000, with TXT record fields:

```
manufacturer=KEF
model=LSX II LT
fv=p20.2.1.86.0xdc74e88
deviceid=84:17:15:0A:06:2B
```

`fv` carries the firmware version (`2.1.86.0xdc74e88`, matching
`settings:/version`); `deviceid` is the speaker's MAC.

**Quirk:** resolving the AirPlay service and connecting to it (e.g. via
`NWConnection` on macOS) defaults to the advertised IPv6 link-local
address (`fe80::...%en0`) rather than IPv4, unless IPv4 is explicitly
forced. See `docs/quirks.md`: "Bonjour resolve defaults to IPv6
link-local".

## Confirm over HTTP, not just Bonjour

Bonjour tells you a KEF speaker exists and its name/port, but not that
the `/api/` HTTP surface this repo talks to is reachable at a given IP —
that only the API itself can confirm. After resolving a candidate IP
(from any option above), confirm it the same way `docs/verification.md`
does:

```bash
curl -sS "http://<candidate-ip>/api/getData?path=settings:/deviceName&roles=value"
```

A `200` with a `string_` envelope confirms the IP is this speaker's API
surface; anything else (connection refused, wrong device name) means
keep looking. KEF Now's setup screen follows the same pattern — it
resolves candidates via Bonjour, then probes each one over HTTP before
offering it as a choice, rather than trusting the mDNS name alone.
