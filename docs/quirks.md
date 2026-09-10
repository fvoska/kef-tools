# Quirks Log

> Cross-cutting weirdness that doesn't belong to a single endpoint. Append
> to this file as you find things. **Observe first, theorise after** —
> log the raw symptom verbatim before writing the explanation, and label
> any causal claim that hasn't been verified by a clean reproduction.

## Format

```markdown
### YYYY-MM-DD — short title

**Observed:** Exactly what happened. Verbatim where possible.
**Where:** Path / file / command / setup.
**Mental model said:** What we expected and why.
**Possible cause (unverified):** Speculation, clearly labelled.
**Clean repro:** Steps that reproduce it from a known state.
**Status:** open / explained / wontfix.
```

---

## Firmware-specific behaviour

*(LSX II LT runs the 1.6 firmware line. LSX II / LS50 W2 run 2.x. Drop
entries here when something the 2.x docs claim doesn't hold on 1.6 — or
vice versa.)*

---

## Response shape inconsistencies

*(Drop entries here when the value envelope, array wrapping, or role
behaviour differs from `docs/api/overview.md`.)*

---

## State race conditions

*(Drop entries here when two reads racing produce different answers, or
when a write doesn't propagate before the next read.)*

---

## Things community libs claim that LSX II LT doesn't honour

*(Drop entries here when a community library's documented endpoint
returns 404 or behaves differently against the actual speaker.)*

---

## First-contact failures

*(If `docs/verification.md` smoke tests fail in an interesting way, log
it here so the next person doesn't re-debug it.)*
