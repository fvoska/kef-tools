# KEF Now (macOS menu bar app)

Shows what the KEF LSX II LT is playing and controls transport, volume and
mute through the speaker's local HTTP API. Design:
`../../docs/superpowers/specs/2026-09-11-kef-now-menubar-design.md`.

## Build and run

```bash
swift test                 # KefKit unit tests
./scripts/bundle.sh        # → build/KEF Now.app
open "build/KEF Now.app"
```

First launch shows a setup screen that searches the network for KEF
speakers and also accepts a manual IP address. Change the speaker later via
the gear in the widget. The address is stored in `UserDefaults` under
`kefHost`; `defaults delete com.fvoska.kefnow kefHost` brings the setup
screen back.

## Layout

- `Sources/KefKit` — API client, models, event loop, `SpeakerStore` (no UI)
- `Sources/KefNow` — SwiftUI `MenuBarExtra` app
- `Tests/KefKitTests` — unit tests with fixtures captured from the speaker
- `Support/Info.plist`, `scripts/bundle.sh` — app bundle packaging
