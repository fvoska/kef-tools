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
