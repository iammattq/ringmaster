#!/bin/sh
# T842: this branch's Flow with no landing notice, checked and pictured, and the same script on its base's build for the before frames.
#   ringmaster heavy t842-e2e --kind capture --on pc --out <dir> sh board/e2e/t842-pc.sh <base commit>
# With no base: the check alone, no pictures.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
if [ $# = 0 ]; then build . build; cd board; exec node e2e/t842.mjs --check; fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t842.mjs --before
node e2e/t842.mjs
