# Repo-root shortcuts. macOS app: apps/macos/README.md; Omarchy plugin: apps/omarchy/README.md.
MACOS := apps/macos
OMARCHY := apps/omarchy

.PHONY: install build test macos-cli omarchy-install omarchy-uninstall omarchy-test omarchy-bundle omarchy-test-shell omarchy-test-window omarchy-test-host omarchy-fans-install omarchy-fans-uninstall

## Build KEF Now, quit the running copy, install to /Applications, launch.
install:
	$(MACOS)/scripts/local-setup.sh

## Build the .app bundle into apps/macos/build without installing.
build:
	$(MACOS)/scripts/bundle.sh

## Run the KefKit unit tests.
test:
	swift test --package-path $(MACOS)

## Put the kef-now command on the PATH on a Mac: the EQ, profiles and calibration in a terminal.
macos-cli:
	$(MACOS)/scripts/install-cli.sh

## Link the Omarchy shell plugin into ~/.config/omarchy/plugins and enable it.
## Asks whether the volume keys should drive the speaker (ARGS=--volume-keys / --no-volume-keys).
omarchy-install:
	$(OMARCHY)/scripts/install.sh $(ARGS)

## Give the volume keys back, disable the plugin and remove its links.
omarchy-uninstall:
	$(OMARCHY)/scripts/uninstall.sh

## Quiet PC fans during calibration: install the helper that may slow them down (asks for the password), or remove it.
omarchy-fans-install:
	$(OMARCHY)/scripts/fans.sh install

omarchy-fans-uninstall:
	$(OMARCHY)/scripts/fans.sh uninstall

## Rebuild the plugin's JS bundle (core/ + RxJS) into build/kef-core.js. Commit the result.
omarchy-bundle:
	cd $(OMARCHY) && npm ci --no-audit --no-fund
	cd $(OMARCHY)/fvoska.kef-now && node tools/bundle.mjs

## Run the Omarchy plugin's logic tests (node) and the Python helpers' (needs NumPy).
omarchy-test:
	cd $(OMARCHY)/fvoska.kef-now && node --test "tests/**/*.test.js"
	python3 -m unittest discover -s $(OMARCHY)/fvoska.kef-now/tests -p "test_*.py"

## Run the bundle inside Quickshell's JS engine (needs Quickshell; not run in CI).
omarchy-test-shell:
	$(OMARCHY)/fvoska.kef-now/tests/rx-shell.sh

## Draw the EQ window and run the real Service.qml in Qt, with stand-ins for the
## shell (needs Qt 6's qmlscene; service.sh also port 80 on 127.0.0.2).
omarchy-test-window:
	$(OMARCHY)/fvoska.kef-now/tests/qml/render.sh
	$(OMARCHY)/fvoska.kef-now/tests/qml/service.sh

## Run the kef-now command as on a Mac: without the shell, with a pretend
## speaker and pretend sound devices (silent; needs Linux's unshare).
omarchy-test-host:
	$(OMARCHY)/fvoska.kef-now/tests/host.sh
