# KEF Speaker HTTP API — Protocol Primer

> Status: reverse-engineered, not officially documented by KEF. Everything
> below should be **verified against the actual speaker** before being
> treated as fact. Where this doc reflects observation, it says so; where
> it reflects community claims that we haven't yet confirmed against our
> LSX II LT (baseline run 2026-09-11, firmware 2.1.86), it says "claimed"
> or "rumored".

## Speaker surface

- **Transport:** HTTP/1.1, plaintext (port 80) — **observed** also served
  identically over HTTPS with a self-signed KEF certificate on port 4430
  (firmware 2.1.86, 2026-09-11).
- **Port:** 80 (plain), 4430 (TLS, self-signed) — both verified
- **Auth:** none observed
- **Discoverability:** mDNS / Bonjour — see `docs/discovery.md` for the
  observed service list and TXT record.
- **Models that share this protocol (claimed):** LSX II, LSX II LT, LS50
  Wireless II, LS60. Firmware versions differ across models; our LSX II
  LT runs the 2.1.86 line (`settings:/version` →
  `2.1.86.0xdc74e88`, `settings:/releasetext` → `LSXIILT_V2186`). We
  assume the *protocol envelope* is shared but the *available paths* may
  differ between models/firmware lines — the `broken` rows in
  `docs/api/endpoints.md` are evidence of that on this firmware.

## Endpoints

There are two endpoints under `/api/`:

| Endpoint         | Purpose                          |
| ---------------- | -------------------------------- |
| `GET /api/getData`  | Read a value at a `path`         |
| `POST /api/setData` | Write a value at a `path`        |

Older firmware reportedly accepts `GET /api/setData?...` as well — not
re-tested on firmware 2.1.86 since the JSON-body `POST` form (below) is
confirmed working; still rumored.

## `getData` request shape

```
GET /api/getData?path=<path>&roles=<role>
```

Query params:

- `path` — the address of the value. Path conventions follow a
  `<namespace>:<address>` form. Observed namespaces:
  - `player:` — playback / transport / volume state
  - `settings:` — speaker configuration, including a tree under `/kef/...`
  - `kef:` — vendor-specific structured state (verified: `kef:speedTest/status`)
- `roles` — what aspect of the resource to return. **Observed**
  (firmware 2.1.86): `value` returns the raw value; `@all` returns the
  full node description (title, `modifiable`, `timestamp`, `value`,
  `defaultValue`, `type`, `path` — see the `setData` section below).
  `activated`/`type` roles remain rumored.

Example:

```
GET /api/getData?path=player:volume&roles=value
```

## `setData` request shape

**Observed** (LSX II LT firmware 2.1.86, 2026-09-11): JSON body on POST.

```
POST /api/setData HTTP/1.1
Content-Type: application/json

{"path":"player:volume","roles":"value","value":{"type":"i32_","i32_":30}}
```

Response body: `true`. Envelope values are scalars, not arrays
(`"i32_":30`). Transport commands use `"roles":"activate"` and a bare
`{"control":"pause"}` value on `player:player/control`.

The API is also served on `https://<ip>:4430` with a self-signed KEF
certificate; both ports answered identically on this firmware.

### Signed changes

**Observed** (LSX II LT firmware 2.2.91, 2026-12-26): a `setData` of `kef:eqProfile/v2` over plain HTTP is refused with 401
`Forbidden`. Reading over plain HTTP still works. Whether other paths (volume, input) are refused too is not known yet.

**Observed** (same speaker and day): it takes the change when it is sent as pykefcontrol 1.0.2 does, which has it from KEF
Connect 1.32. Changes then go to `https://<ip>:4430`:

- The certificate is issued by KEF's own authority (`CN=KEF-CA`, valid until 2045-04-11), for the speaker's IP address.
- A client first names itself: `POST /api/setData` with `{"path":"webserver:addUser","role":"activate","value":{"name":USER,
  "password":PASSWORD,"title":""}}`, not signed. "already exists" is as good as success. KEF Connect uses one fixed name for
  everyone without a KEF account. The password follows from the name: `md5("yek_" + USER + "_user")`.
- Every `POST` carries `Authorization: HMAC_SHA256 b64(USER).b64(NONCE).MILLISECONDS.SIGNATURE`, where the signature is the
  HMAC-SHA256 of `USER.b64(NONCE).MILLISECONDS.URL.BODY` with the key `sha256(NONCE + PASSWORD)`. `GET` is not signed.
- KEF Connect writes `"role"`, not `"roles"`, in the body.
- *(claimed)* To a name it does not know the speaker answers 401 only after about 10 s.

Since the speaker takes any name from anyone, this does not keep other programs on the network out.

KEF Now does this in `apps/omarchy/fvoska.kef-now/bin/kef-now-send`, only for a path that was refused.

---

A `GET` with `roles=@all` on a settings path returns the full node
description rather than just the value, e.g.:

```json
{"title":"Mute","modifiable":true,"timestamp":1789121045735,"value":{"type":"bool_","bool_":false},"defaultValue":{"type":"bool_","bool_":false},"type":"value","path":"settings:/mediaPlayer/mute"}
```

## The value-type envelope

Values are wrapped in a typed envelope:

```json
{ "type": "<type-tag>", "<type-tag>": <value> }
```

**Observed** (firmware 2.1.86, 2026-09-11): the type tag is repeated as
the key holding a **scalar**, not an array — earlier community examples
showing `[60]` do not match this firmware. Tags seen:

| Type tag             | Holds                    | Example                                                          |
| --------------------- | ------------------------ | ----------------------------------------------------------------- |
| `i32_`                | 32-bit signed int        | `{"type":"i32_","i32_":30}`                                      |
| `i64_`                | 64-bit signed int        | `{"type":"i64_","i64_":315800}` (`player:player/data/playTime`)  |
| `i16_`                | 16-bit signed int        | `{"type":"i16_","i16_":2}` (`settings:/kef/host/volumeStep`)     |
| `string_`             | UTF-8 string             | `{"type":"string_","string_":"KEF LSX II LT"}`                   |
| `bool_`               | boolean                  | `{"type":"bool_","bool_":false}`                                 |
| `kefPhysicalSource`   | active input enum        | `{"type":"kefPhysicalSource","kefPhysicalSource":"wifi"}`        |
| `kefSpeakerStatus`    | power state enum         | `{"type":"kefSpeakerStatus","kefSpeakerStatus":"powerOn"}`       |
| `kefWakeUpSource`     | wake-up source enum      | `{"type":"kefWakeUpSource","kefWakeUpSource":"wakeup_default"}`  |
| `playerPlayMode`      | player play-mode enum    | `{"type":"playerPlayMode","playerPlayMode":"normal"}`            |
| `kefSpeedTestStatus`  | speed-test status enum   | `{"type":"kefSpeedTestStatus","kefSpeedTestStatus":"idle"}`      |
| `f32_`                | 32-bit float             | *(claimed, used for EQ values, not yet observed)*                |

## Response shape

**Observed** (firmware 2.1.86, 2026-09-11): `getData` with `roles=value`
responds with a JSON array holding one envelope object, scalar-valued:

```json
[{"type":"i32_","i32_":30}]
```

See `docs/api/paths/player-volume.md` for the captured response.

## Errors

**Observed** (firmware 2.1.86, 2026-09-11): an unknown path returns
**HTTP 500**, not 404:

```json
{"error":{"actionReply":{},"title":"Error","name":"CMAbstractWorker::invalidPath","data":{},"message":"Node at path '<p>' does not exist"}}
```

Several paths listed by community libraries do not exist on this
firmware and return this error — see the `broken` rows in
`docs/api/endpoints.md` and the quirks entry "non-existent paths listed
by community libraries" in `docs/quirks.md`.

- **500** `CMAbstractWorker::invalidPath` — unknown path (observed).
- **400** — malformed envelope or wrong type for the path (claimed, not
  yet observed).
- **200 with body `true`** — observed success response for `setData`.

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
