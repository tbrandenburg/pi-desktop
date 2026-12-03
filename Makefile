SHELL := /bin/bash
.DEFAULT_GOAL := help

# Recursively (lazily) expanded: re-reads package.json on every reference, so
# it reflects the version *after* a version-bump target has just run it,
# even within the same `make` invocation (e.g. `make release-patch`).
VERSION = $(shell node -p "require('./package.json').version")

.PHONY: assistant-ui-drift-check assistant-ui-upstream-check help install run stop test lint check audit build build-renderer build-main clean \
        dist dist-linux dist-win dist-mac pack \
        run-bundled run-linux run-win run-mac \
        e2e-packaged e2e-kilo \
        install-app install-app-linux uninstall-app uninstall-app-linux \
        version-patch version-minor version-major release publish \
        release-patch release-minor release-major

help:
	@printf '%s\n' \
	  'make install / run / stop / clean' \
	  'make check / test / audit' \
	  'make assistant-ui-drift-check / assistant-ui-upstream-check' \
	  'make build / pack / dist / dist-linux / dist-win / dist-mac' \
	  'make run-bundled / run-linux / run-win / run-mac' \
	  'make e2e-packaged (deterministic Playwright; build first with make pack)' \
	  'make e2e-kilo (live anonymous free-model test; build first)' \
	  'make install-app / uninstall-app (Linux)' \
	  'make version-patch / version-minor / version-major' \
	  'make release / publish / release-patch / release-minor / release-major'

## Install the locked dependencies
install:
	npm ci

## Build and launch the Electron app
run:
	npm run dev

## Stop any running Electron processes started by 'make run' in this repo. Never uses a bare 'pkill -f <name>': that matches
stop:
	@repo_dir=$$(pwd); \
	for pattern in "electron \."; do \
		pgrep -f "$$pattern" 2>/dev/null | while read -r pid; do \
			pid_cwd=$$(readlink -f "/proc/$$pid/cwd" 2>/dev/null); \
			if [ "$$pid_cwd" = "$$repo_dir" ]; then \
				kill "$$pid" 2>/dev/null && echo "make: stopped $$pattern (pid $$pid)"; \
			fi; \
		done; \
	done; \
	true

## Soft duration breaches warn; hard breaches fail.
test:
	@bash scripts/check-test-duration.sh

## Type-check code (renderer + main); runs oxlint; also warns on source files
## over 500 LOC and on test files that exceed 500 LOC or a 2:1 test:source LOC ratio
lint:
	npm run assistant-ui:drift-check
	npm run check
	npm run lint:oxlint
	npm run check:pi-lockstep
	@find src -path "src/renderer/upstream" -prune -o \( -name "*.ts" -o -name "*.tsx" -o -name "*.mts" -o -name "*.cts" \) -print | grep -Ev '\.test\.' | xargs wc -l | grep -v ' total$$' | awk '$$1>500{print "WARNING: " $$2 " has " $$1 " lines"}'
	npm run check:test-ratio
	@set -e; report=$$(mktemp); trap 'rm -f "$$report"' EXIT; \
	  npm test -- --coverage --reporter=default --reporter=json --outputFile.json="$$report"; \
	  bash scripts/check-coverage-ratchet.sh; \
	  bash scripts/check-test-duration.sh --report "$$report"

## Full local quality gate
check: lint

## Audit dependencies for known vulnerabilities
audit:
	npm audit --audit-level=high --omit=dev

## Build renderer + main for production
build:
	npm run build

build-renderer:
	npm run build:renderer

build-main:
	npm run build:main

## Package app directory without creating an installer (fast local verification)
pack: build
	npx electron-builder --dir

## Build installers for the current host platform
dist: build
	npx electron-builder

## Build Linux AppImage
dist-linux: build
	APPIMAGE_EXTRACT_AND_RUN=1 npx electron-builder --linux AppImage

## Build Windows installer (nsis) + portable exe.
## Cross-building from Linux requires 'wine' (and 'mono' for some installers):
##   sudo apt-get install wine mono-complete
dist-win: build
	@command -v wine >/dev/null 2>&1 || { \
		echo "error: 'wine' is required to build Windows targets from Linux."; \
		echo "Install it first, e.g.: sudo apt-get install wine mono-complete"; \
		exit 1; \
	}
	npx electron-builder --win nsis portable --x64

## Build macOS dmg + zip (universal, unsigned). Must run on real macOS
## hardware -- unlike Windows/wine, there is no cross-build path for mac.
dist-mac: build
	@[ "$$(uname -s)" = "Darwin" ] || { \
		echo "error: 'make dist-mac' must run on real macOS hardware (uname -s != Darwin)."; \
		echo "This target has no cross-build path (unlike dist-win via wine)."; \
		exit 1; \
	}
	npx electron-builder --mac dmg zip --universal

## Remove build artifacts
clean:
	rm -rf dist-main dist-renderer release
	rm -rf node_modules

## --- Run the already-built (bundled) app ----------------------------------

## Run whatever was built for the current host platform (Linux or Windows)
run-bundled:
	@case "$$(uname -s)" in \
		Linux*) $(MAKE) run-linux ;; \
		MINGW*|MSYS*|CYGWIN*) $(MAKE) run-win ;; \
		Darwin*) $(MAKE) run-mac ;; \
		*) echo "error: unsupported host platform for 'make run-bundled': $$(uname -s)"; \
		   echo "Run 'make run-linux', 'make run-win', or 'make run-mac' explicitly instead."; \
		   exit 1 ;; \
	esac

## Launch with the normal sandbox and GPU settings.
run-linux:
	@appimage=$$(ls -t release/*.AppImage 2>/dev/null | head -n1); \
	if [ -z "$$appimage" ]; then \
		echo "error: no .AppImage found under release/. Run 'make dist-linux' first."; \
		exit 1; \
	fi; \
	chmod +x "$$appimage"; \
	echo "Running: $$appimage"; \
	"$$appimage"

## Run the built Windows app (make dist-win must have run first).
run-win:
	@exe=$$(ls -t release/win-unpacked/*.exe 2>/dev/null | head -n1); \
	if [ -z "$$exe" ]; then \
		exe=$$(ls -t release/*portable*.exe 2>/dev/null | head -n1); \
	fi; \
	if [ -z "$$exe" ]; then \
		exe=$$(ls -t release/*setup*.exe 2>/dev/null | head -n1); \
	fi; \
	if [ -z "$$exe" ]; then \
		echo "error: no Windows .exe found under release/. Run 'make dist-win' first."; \
		exit 1; \
	fi; \
	case "$$(uname -s)" in \
		MINGW*|MSYS*|CYGWIN*) \
			echo "Running: $$exe"; \
			"$$exe" ;; \
		*) \
			command -v wine >/dev/null 2>&1 || { \
				echo "error: 'wine' is required to run a Windows .exe from $$(uname -s)."; \
				echo "Install it first, e.g.: sudo apt-get install wine mono-complete"; \
				exit 1; \
			}; \
			echo "Running via wine: $$exe"; \
			wine "$$exe" ;; \
	esac

## Run the built macOS app (make dist-mac must have run first, on macOS).
run-mac:
	@[ "$$(uname -s)" = "Darwin" ] || { \
		echo "error: 'make run-mac' requires macOS ('open' is macOS-only)."; \
		exit 1; \
	}
	@app=$$(ls -td release/mac-universal/*.app release/mac/*.app 2>/dev/null | head -n1); \
	if [ -z "$$app" ]; then \
		echo "error: no .app found under release/. Run 'make dist-mac' first."; \
		exit 1; \
	fi; \
	echo "Running: $$app"; \
	open "$$app"

## Both suites use the existing packaged Linux executable under Xvfb.
e2e-packaged:
	xvfb-run -a npm run test:e2e

e2e-kilo:
	xvfb-run -a npm run test:e2e -- --kilo

## --- Install/uninstall the bundled app as a 'pi-desktop' command ----------

## Dispatch 'make install-app'/'make uninstall-app' by host platform.
install-app:
	@case "$$(uname -s)" in \
		Linux*) $(MAKE) install-app-linux ;; \
		*) echo "error: 'make install-app' currently only supports Linux (got $$(uname -s))."; \
		   exit 1 ;; \
	esac

uninstall-app:
	@case "$$(uname -s)" in \
		Linux*) $(MAKE) uninstall-app-linux ;; \
		*) echo "error: 'make uninstall-app' currently only supports Linux (got $$(uname -s))."; \
		   exit 1 ;; \
	esac

## Install the built Linux AppImage as the 'pi-desktop' command.
install-app-linux:
	@appimage=$$(ls -t release/*.AppImage 2>/dev/null | head -n1); \
	if [ -z "$$appimage" ]; then \
		echo "error: no .AppImage found under release/. Run 'make dist-linux' first."; \
		exit 1; \
	fi; \
	share_dir="$$HOME/.local/share/pi-desktop"; \
	bin_dir="$$HOME/.local/bin"; \
	apps_dir="$$HOME/.local/share/applications"; \
	mkdir -p "$$share_dir" "$$bin_dir" "$$apps_dir"; \
	cp "$$appimage" "$$share_dir/pi-desktop.AppImage"; \
	chmod +x "$$share_dir/pi-desktop.AppImage"; \
	cp -f assets/icon.png "$$share_dir/icon.png" 2>/dev/null || true; \
	ln -sf "$$share_dir/pi-desktop.AppImage" "$$bin_dir/pi-desktop"; \
	printf '%s\n' \
		"[Desktop Entry]" \
		"Type=Application" \
		"Name=Pi Desktop" \
		"Comment=Pi coding agent with assistant-ui" \
		"Exec=\"$$share_dir/pi-desktop.AppImage\"" \
		"Icon=$$share_dir/icon.png" \
		"Categories=Development;" \
		"Terminal=false" \
		> "$$apps_dir/dev.pi.desktop.desktop"; \
	echo "Installed: $$bin_dir/pi-desktop -> $$share_dir/pi-desktop.AppImage"; \
	echo "Installed launcher entry: $$apps_dir/dev.pi.desktop.desktop"; \
	case ":$$PATH:" in \
		*":$$bin_dir:"*) ;; \
		*) echo "warning: $$bin_dir is not on your PATH -- add e.g. 'export PATH=\"$$bin_dir:\$$PATH\"' to your shell rc file to run 'pi-desktop' directly." ;; \
	esac

## Remove everything 'make install-app' installed.
uninstall-app-linux:
	@share_dir="$$HOME/.local/share/pi-desktop"; \
	bin_dir="$$HOME/.local/bin"; \
	apps_dir="$$HOME/.local/share/applications"; \
	rm -f "$$bin_dir/pi-desktop"; \
	rm -rf "$$share_dir"; \
	rm -f "$$apps_dir/dev.pi.desktop.desktop"; \
	echo "Removed pi-desktop command, launcher entry, and $$share_dir."

## --- Versioning & release -------------------------------------------------

## Bump patch version (0.1.0 -> 0.1.1): commit + git tag, no push
version-patch: check
	npm version patch -m "chore(release): v%s"

## Bump minor version (0.1.0 -> 0.2.0): commit + git tag, no push
version-minor: check
	npm version minor -m "chore(release): v%s"

## Bump major version (0.1.0 -> 1.0.0): commit + git tag, no push
version-major: check
	npm version major -m "chore(release): v%s"

## Push the current release commit and its version tag to origin.
release:
	git push origin HEAD
	git push origin "v$(VERSION)"

## Create the GitHub release for the current version's tag (notes only).
publish:
	@command -v gh >/dev/null 2>&1 || { \
		echo "error: 'gh' (GitHub CLI) is required to publish a release."; \
		exit 1; \
	}
	gh release create "v$(VERSION)" --title "v$(VERSION)" --generate-notes

## One-shot release flows: bump -> push -> publish. The tag push triggers
## CI to build and attach the AppImage/portable exe artifacts automatically.
release-patch: version-patch release publish
release-minor: version-minor release publish
release-major: version-major release publish

# Verify copied components without network access or source changes.
assistant-ui-drift-check:
	npm run assistant-ui:drift-check

# Compare the reviewed blob inventory with the latest stable release.
assistant-ui-upstream-check:
	npm run assistant-ui:upstream-check
