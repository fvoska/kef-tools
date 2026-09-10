# `<namespace:path>`

> Copy this file when documenting a new endpoint. Filename convention:
> `<namespace>-<dashed-path>.md` (e.g. `player:volume` →
> `player-volume.md`, `settings:/kef/host/speakerStatus` →
> `settings-kef-host-speakerStatus.md`).

## Path

`<namespace:path>` — what this addresses in one sentence.

## Methods

- `GET /api/getData?path=<...>&roles=value` — read
- `POST /api/setData?path=<...>` — write *(only if writable; omit otherwise)*

## Query parameters

- `roles=value` — the only role observed for this path so far
- *(list any other roles tried, with their effect or "no effect"
  observed)*

## Request body (setData only)

For writable paths only. Replace with the exact wire format:

```
POST /api/setData?path=<...>&roles=value HTTP/1.1
Host: <KEF_IP>
Content-Type: application/x-www-form-urlencoded

value=<url-encoded-json-envelope>
```

Body envelope:

```json
{"type":"<type-tag>","<type-tag>":[<value>]}
```

## Response shape

The exact response captured from a real speaker (paste verbatim from
`tools/probe.py` output or a `docs/api/captures/` entry):

```json
<paste here>
```

## Behaviour

- Idempotent? — yes/no, and what happens on repeated identical writes.
- Side effects beyond the obvious? — does writing volume also update
  another path? Does it emit any async notification? (Watch with
  `tools/watch.py` on suspected related paths.)
- Range / accepted values — observed bounds.
- Persists across reboot? — note if known.

## Quirks

- *(Anything unexpected. Cross-link to entries in `docs/quirks.md`.)*

## Source

- *(Where we first learned of this path: community lib + link, mitmproxy
  capture + flow name in `docs/capture/findings.md`, or "stumbled on
  while exploring".)*

## Last verified

- Firmware: *(read from `settings:/kef/host/speakerStatus` or the KEF
  Connect app)*
- Speaker model: KEF LSX II LT *(or whatever model the verification was
  done on)*
- Date: YYYY-MM-DD
