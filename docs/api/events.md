# Event queue (`/api/event/*`)

**Observed** on LSX II LT firmware 2.1.86, 2026-09-11.

## Subscribe

```
POST /api/event/modifyQueue
Content-Type: application/json

{"subscribe":[{"path":"player:volume","type":"itemWithValue"},
              {"path":"player:player/data","type":"itemWithValue"}],
 "unsubscribe":[]}
```

Response: a JSON string holding the queue id **with braces**, e.g.
`"{eb808ddc-3d52-4382-93e1-cbd6652d74b8}"`. Pass it verbatim (percent-encoded
braces are also accepted on the next request).

## Poll

```
GET /api/event/pollQueue?queueId={eb808ddc-...}&timeout=10
```

Blocks up to `timeout` seconds, then returns an array (possibly empty):

```json
[{"itemType":"update","itemValue":{"i64_":59172,"type":"i64_"},
  "path":"player:player/data/playTime","rowsEvents":[]}]
```

`itemValue` has the same shape as the element inside the `getData` array
for that path. `player:player/data/playTime` fires about once per second
while playing.

## Own writes echo back

**Observed:** a `setData` write made by the same client that holds the
queue shows up as an event on that queue — e.g. writing
`player:volume` produces an `itemType: "update"` event for
`player:volume` carrying the new value, indistinguishable from a change
made elsewhere (IR remote, KEF Connect, another AirPlay/Cast sender). A
client that applies every event verbatim will re-apply its own write;
KEF Now suppresses this by matching the echoed value against a
short-lived record of its own in-flight writes. See
`docs/quirks.md` ("own writes echo as events") and
`docs/capture/findings.md`, 2026-09-11 session.

## Lifetime

pykefcontrol recreates the queue when more than 50 s pass between polls.
Treat any non-200 response or decode failure as "queue lost": subscribe
again and refetch every path.
