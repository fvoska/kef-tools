# Repo-root shortcuts. macOS app: apps/macos/README.md; Omarchy plugin: apps/omarchy/README.md.
MACOS := apps/macos
OMARCHY := apps/omarchy

.PHONY: install build test omarchy-install omarchy-test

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
omarchy-install:
	$(OMARCHY)/scripts/install.sh

## Run the Omarchy plugin's logic tests (node).
omarchy-test:
	node --test $(OMARCHY)/fvoska.kef-now/tests/
