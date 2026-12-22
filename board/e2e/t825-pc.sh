#!/bin/sh
# T825: Release… pressed on this branch's build (the checks, the after frames) and on the base's (the before frames).
#   ringmaster heavy t825-e2e --kind capture --on pc --out <dir> sh board/e2e/t825-pc.sh <base commit>
# With this project's state too (the designer's data, never in git), in the job's environment as t824-pc.sh's:
#   T825_LIVE_B64=$(gzip -c <state.json> | base64 -w0) HEAVY_ENV=T825_LIVE_B64 ringmaster heavy …
# <state.json>: /api/state's answer trimmed, with recordedAt
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "${1:?base commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t825.mjs --before
node e2e/t825.mjs
