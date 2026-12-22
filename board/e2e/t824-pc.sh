#!/bin/sh
# T824: this branch's Flow checks and after frames, and the same script on the base's build for the before frames.
# The state is the designer's data (never in git), so it goes in the job's environment (as t539-live-pc.sh's does):
#   T824_LIVE_B64=$(gzip -c <live.json> | base64 -w0) HEAVY_ENV=T824_LIVE_B64 \
#     ringmaster heavy t824-e2e --kind capture --on pc --out <dir> sh board/e2e/t824-pc.sh 1bc67a89 ["<board>-<frame>-<width> …"]
# <live.json>: { state: /api/state's answer trimmed, with recordedAt; notes: { "releases/<version>": its file's text } }
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
mkdir "$tmp/base"
if [ -n "${2:-}" ]; then export FRAMES="$2"; fi
git archive "${1:?base commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t824.mjs --before & before=$!
node e2e/t824.mjs
wait $before
