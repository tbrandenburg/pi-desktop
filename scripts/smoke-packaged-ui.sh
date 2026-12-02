#!/usr/bin/env bash
# Secret-free smoke of the actual Linux packaged build, not a dev browser.
# Run under xvfb-run on CI. The browser's CDP port and profile are disposable.
set -Eeuo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"
OUT=${SMOKE_OUTPUT_DIR:-"$ROOT/smoke-artifacts"}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
PROFILE=$(mktemp -d)
APP="$ROOT/release/linux-unpacked/pi-desktop"
PORT=
PID=

cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "$PID" ]]; then
    kill -TERM -- "-$PID" 2>/dev/null || true
    for _ in {1..20}; do
      kill -0 "$PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
  fi
  rm -rf "$PROFILE"
  if [[ "$status" != 0 ]]; then
    tail -n 80 "$OUT/electron.log" 2>/dev/null || true
    tail -n 80 "$OUT/smoke.log" 2>/dev/null || true
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
: > "$OUT/electron.log"
: > "$OUT/smoke.log"
rm -f "$OUT/startup.png"
[[ -x "$APP" ]] || { echo "Missing packaged executable: $APP" | tee -a "$OUT/smoke.log"; exit 1; }

mkdir -p "$PROFILE"/{home,config,cache,data,agent,workspace,user-data}
# Do not read the runner's Pi settings, sessions, or Electron profile.
export HOME="$PROFILE/home"
export XDG_CONFIG_HOME="$PROFILE/config"
export XDG_CACHE_HOME="$PROFILE/cache"
export XDG_DATA_HOME="$PROFILE/data"
export PI_CODING_AGENT_DIR="$PROFILE/agent"
unset PI_DESKTOP_WEB_BRIDGE PI_DESKTOP_WEB_BRIDGE_HEADLESS PI_DESKTOP_WEB_BRIDGE_PORT VITE_DEV_SERVER_URL
# No provider secrets are supplied by CI. Do not copy any existing auth files.
for candidate in $(shuf -i 9222-9399 -n 40); do
  if ! ss -ltnH "sport = :$candidate" | grep -q .; then
    PORT=$candidate
    break
  fi
done
[[ -n "$PORT" ]] || { echo "No free CDP port" | tee -a "$OUT/smoke.log"; exit 1; }
VERSION=$(node -p "require('./package.json').version")
printf 'Packaged version: %s\nCommit: %s\n' "$VERSION" "${GITHUB_SHA:-$(git rev-parse HEAD)}" > "$OUT/build.txt"

# The runner is disposable. --no-sandbox is only a CI launch flag (not a
# shipped app option); the real app's preload and IPC path remain in use.
# Start a separate process group so cleanup never kills unrelated processes.
setsid "$APP" "$PROFILE/workspace" --no-sandbox --disable-gpu \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port="$PORT" \
  --user-data-dir="$PROFILE/user-data" > "$OUT/electron.log" 2>&1 < /dev/null &
PID=$!

# A bounded startup check must fail on a blank renderer or an absent backend.
# A failure may still produce an image; a process that never opens a window
# naturally cannot provide one.
if ! timeout 75s ./node_modules/.bin/tsx scripts/cdp-drive.ts "$PORT" smoke "$OUT/startup.png" "$VERSION" "$PROFILE/workspace" >> "$OUT/smoke.log" 2>&1; then
  if [[ ! -s "$OUT/startup.png" ]]; then
    timeout 10s ./node_modules/.bin/tsx scripts/cdp-drive.ts "$PORT" screenshot "$OUT/startup.png" >> "$OUT/smoke.log" 2>&1 || true
  fi
  exit 1
fi
[[ -s "$OUT/startup.png" ]] || { echo "Screenshot missing" | tee -a "$OUT/smoke.log"; exit 1; }
cat "$OUT/smoke.log"
