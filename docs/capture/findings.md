# Capture Findings Log

> Running log of what was learned from mitmproxy capture sessions
> against the KEF Connect app. Newest at the top. Cross-link entries to
> per-path cards in `docs/api/paths/` and to `docs/quirks.md` for
> behavioural weirdness.

## Format

```markdown
## YYYY-MM-DD — <feature exercised>

- Flow file: `docs/capture/flows/<file>.flows`
- App version: <version from app's about screen>
- Firmware: <from settings:/kef/host/speakerStatus>

### New paths

- `<namespace:path>` — what it does, R/W, observed request/response

### Confirmed-as-claimed paths

- `<namespace:path>` — already in endpoints.md as rumored, now verified

### Surprises / quirks

- Anything unexpected. Promote to `docs/quirks.md` if cross-cutting.
```

---

<!-- Append new sessions above this line -->
