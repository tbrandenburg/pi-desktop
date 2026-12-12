#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${1:?Usage: bash website/build.sh OUTPUT_DIRECTORY}"
mkdir -p "$out"
if [ -n "$(ls -A "$out")" ]; then
  echo "Website output directory must be empty: $out" >&2
  exit 1
fi
mkdir -p "$out/assets" "$out/live-ui-demo"
cp "$root/website/index.html" "$root/website/styles.css" "$root/website/demo.js" "$out/"
cp "$root/assets/icon.png" "$root/assets/screenshot.png" "$out/assets/"
for name in default dashboard move-widget task-list live-status prompt-template composer-widget reset-ui; do
  cp "$root/assets/live-ui-demo/$name.svg" "$out/live-ui-demo/"
done
cp "$root/assets/live-ui-demo/index.html" "$out/live-ui-demo/"
touch "$out/.nojekyll"
