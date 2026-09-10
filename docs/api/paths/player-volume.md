# `player:volume`

> Worked example. Filled from the baseline batch_probe run + a deliberate
> volume change observed with `tools/watch.py`. Replace `<...PASTE...>`
> markers with real captured values before treating any of this as fact.

## Path

`player:volume` — current playback volume, expressed as a 0–100 integer.

## Methods

- `GET /api/getData?path=player:volume&roles=value` — read current volume
- `POST /api/setData?path=player:volume&roles=value&value=<envelope>` — set volume

## Query parameters

- `roles=value` — returns the raw integer in an envelope
- `roles=@all` — returns the full record (claimed; verify and document the diff)

## Request body (setData)

Sent as a query-string value (claimed; **verify**: some libraries POST a
form body instead):

```
POST /api/setData?path=player:volume&roles=value&value=%7B%22type%22%3A%22i32_%22%2C%22i32_%22%3A%5B60%5D%7D HTTP/1.1
Host: <KEF_IP>
```

Decoded `value` parameter:

```json
{"type":"i32_","i32_":[60]}
```

## Response shape

**Placeholder — replace with `tools/probe.py player:volume` output:**

```json
<...PASTE RAW RESPONSE FROM BASELINE RUN HERE...>
```

Expected shape based on community reports (treat as hypothesis, not
truth):

```json
[
  {"type": "i32_", "i32_": [60]}
]
```

## Behaviour

- **Range:** 0–100 (claimed). Capped by `settings:/kef/host/maximumVolume`
  if that's been set lower in the app.
- **Idempotent:** writing the same value twice has no observable effect
  beyond the first write. *(Verify with `watch.py` while pressing same
  volume twice from app.)*
- **Side effects:** observed-via-app — changing volume in KEF Connect
  also updates the player record; setting volume here should propagate
  to the app within ~1 second (Bonjour/push-style update).
- **Persists across reboot:** unknown — test by setting a non-default
  value, power-cycling, re-reading.

## Quirks

- Mute and volume are independent: `player:mute=true` doesn't reset
  `player:volume` to 0. To restore audio, write `player:mute=false`, not
  re-write the volume. *(Verify.)*
- Some firmware reportedly accepts `GET /api/setData?...` for backwards
  compat — record whether 1.6 LSX II LT does too.

## Source

- First seen: [pykefcontrol](https://github.com/N0ciple/pykefcontrol) — `set_volume()` / `get_volume()`
- Cross-confirmed: Home Assistant integration, HomeSeer thread
- Will be the first path verified against the real speaker in the
  baseline run.

## Last verified

- Firmware: *(read from `settings:/kef/host/speakerStatus`)*
- Speaker model: KEF LSX II LT
- Date: *(YYYY-MM-DD of baseline run)*
