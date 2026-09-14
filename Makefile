# Repo-root shortcuts for the macOS app. See apps/macos/README.md.
MACOS := apps/macos

.PHONY: install build test

## Build KEF Now, quit the running copy, install to /Applications, launch.
install:
	$(MACOS)/scripts/local-setup.sh

## Build the .app bundle into apps/macos/build without installing.
build:
	$(MACOS)/scripts/bundle.sh

## Run the KefKit unit tests.
test:
	swift test --package-path $(MACOS)
