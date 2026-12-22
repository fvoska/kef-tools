# Repo-root shortcuts. macOS app: apps/macos/README.md; Omarchy plugin: apps/omarchy/README.md.
MACOS := apps/macos
OMARCHY := apps/omarchy

.PHONY: install build test omarchy-install omarchy-uninstall omarchy-test omarchy-bundle omarchy-test-shell

## Build KEF Now, quit the running copy, install to /Applications, launch.
install:
	$(MACOS)/scripts/local-setup.sh

## Build the .app bundle into apps/macos/build without installing.
build:
	$(MACOS)/scripts/bundle.sh

## Run the KefKit unit tests.
test:
	swift test --package-path $(MACOS)

## Link the Omarchy shell plugin into ~/.config/omarchy/plugins and enable it.
## Asks whether the volume keys should drive the speaker (ARGS=--volume-keys / --no-volume-keys).
omarchy-install:
	$(OMARCHY)/scripts/install.sh $(ARGS)

## Give the volume keys back, disable the plugin and remove its links.
omarchy-uninstall:
	$(OMARCHY)/scripts/uninstall.sh

## Rebuild the plugin's JS bundle (core/ + RxJS) into build/kef-core.js. Commit the result.
omarchy-bundle:
	cd $(OMARCHY) && npm ci --no-audit --no-fund
	cd $(OMARCHY)/fvoska.kef-now && node tools/bundle.mjs

## Run the Omarchy plugin's logic tests (node) and the Roon helper's (python).
omarchy-test:
	cd $(OMARCHY)/fvoska.kef-now && node --test "tests/**/*.test.js"
	python3 -m unittest discover -s $(OMARCHY)/fvoska.kef-now/tests -p "test_*.py"

## Run the bundle inside Quickshell's JS engine (needs Quickshell; not run in CI).
omarchy-test-shell:
	$(OMARCHY)/fvoska.kef-now/tests/rx-shell.sh
