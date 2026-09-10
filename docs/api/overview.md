# KEF Speaker HTTP API — Protocol Primer

> Status: reverse-engineered, not officially documented by KEF. Everything
> below should be **verified against the actual speaker** before being
> treated as fact. Where this doc reflects observation, it says so; where
> it reflects community claims that we haven't yet confirmed against our
> firmware 1.6 LSX II LT, it says "claimed" or "rumored".

## Speaker surface

- **Transport:** HTTP/1.1, plaintext (no TLS)
- **Port:** 80
- **Auth:** none observed
- **Discoverability:** mDNS / Bonjour (`_airplay._tcp.`, `_raop._tcp.`)
- **Models that share this protocol (claimed):** LSX II, LSX II LT, LS50
  Wireless II, LS60. Firmware versions differ — LSX II LT shipped on
  firmware 1.6 line, LSX II / LS50 W2 on the 2.x line. We assume the
  *protocol envelope* is shared but the *available paths* may differ.

## Endpoints

There are two endpoints under `/api/`:

| Endpoint         | Purpose                          |
| ---------------- | -------------------------------- |
| `GET /api/getData`  | Read a value at a `path`         |
| `POST /api/setData` | Write a value at a `path`        |

Older firmware reportedly accepts `GET /api/setData?...` as well — to be
verified on LSX II LT firmware 1.6.

## `getData` request shape

```
GET /api/getData?path=<path>&roles=<role>
```

Query params:

- `path` — the address of the value. Path conventions follow a
  `<namespace>:<address>` form. Observed namespaces:
  - `player:` — playback / transport / volume state
  - `settings:` — speaker configuration, including a tree under `/kef/...`
  - `kef:` — vendor-specific structured state (claimed)
- `roles` — what aspect of the resource to return. The most common is
  `value` (just the raw value). Other roles documented in the community
  (`@all`, `activated`, `type`) — to be verified.

Example:

```
GET /api/getData?path=player:volume&roles=value
```

## `setData` request shape

```
POST /api/setData?path=<path>
Content-Type: application/x-www-form-urlencoded   # to be verified
Body: value=<json-envelope>&roles=value
```

The exact body format is the **single highest-priority quirk to nail down
in the baseline run** — community libraries differ on whether it's
form-encoded, JSON body, or query-string-only on GET. Test all three with
`tools/probe.py` style requests and document the winner in
`docs/quirks.md`.

## The value-type envelope

Values are wrapped in a typed envelope:

```json
{ "type": "<type-tag>", "<type-tag>": [<value>, ...] }
```

The type tag is repeated as the key holding the array. Observed (or
community-claimed) tags:

| Type tag    | Holds           | Example                                     |
| ----------- | --------------- | ------------------------------------------- |
| `i32_`      | 32-bit signed int | `{"type":"i32_","i32_":[60]}`             |
| `string_`   | UTF-8 string    | `{"type":"string_","string_":["wifi"]}`     |
| `bool_`     | boolean         | `{"type":"bool_","bool_":[true]}` *(claimed)* |
| `i64_`      | 64-bit signed int | *(claimed, not yet observed)*             |
| `f32_`      | 32-bit float    | *(claimed, used for EQ values, not yet observed)* |

**Open question:** is the array ever more than one element? Some
community examples show single-element arrays only, but the envelope is
shaped for multiple. Watch for this during mitmproxy capture sessions —
multi-value EQ payloads are the most likely candidate.

## Response shape

Responses to `getData` come back as a JSON array — wrapped in the same
envelope as outgoing values. The exact wrapping convention varies by
firmware; the baseline batch probe (`tools/batch_probe.py`) records the
raw response for every known path so we can lock down the convention.

A `getData` response observed for `player:volume` (claimed shape):

```json
[
  {
    "type": "i32_",
    "i32_": [60]
  }
]
```

**This shape MUST be verified against the LSX II LT.** Replace with
captured response in `docs/api/paths/player-volume.md` once the baseline
run is complete.

## Errors

- **404** — unknown path. Some community libraries use this to detect
  unsupported features on older firmware.
- **400** — malformed envelope or wrong type for the path.
- **Empty body / 200** — observed for some setData calls; success is
  signalled by the absence of an error rather than a body.

These error behaviours are claimed, not yet verified.

## Verification protocol

Whenever a new path is added to `docs/api/paths/`:

1. Hit it with `tools/probe.py` and capture the raw response.
2. Paste the raw response into the path's card under "Response shape".
3. Note the firmware version and timestamp in "Last verified".
4. If the observed response differs from this overview's claims, update
   `docs/quirks.md` rather than this file. This file describes the
   *general* protocol; specific deviations live with the path.

## References (community work — verify, don't trust)

- [pykefcontrol](https://github.com/N0ciple/pykefcontrol) — Python lib
- [aiokef](https://github.com/basnijholt/aiokef) — async Python (first-gen LSX/LS50W)
- [kefctl](https://github.com/kraih/kefctl) — Perl CLI
- [Home Assistant KEF integration](https://www.home-assistant.io/integrations/kef/)
- [Home Assistant forum: LSX II LT REST API](https://community.home-assistant.io/t/kef-lsx-ii-lt-using-restful-api/955766)
