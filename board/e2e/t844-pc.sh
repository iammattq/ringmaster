#!/bin/sh
# T844: this branch's wheel checks and strip, and the same smooth wheel on its base's build for the before strip.
#   ringmaster heavy t844-e2e --kind capture --on pc --out <dir> sh board/e2e/t844-pc.sh <base commit>
# `check` instead of the commit: the checks alone, no picture kept.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
build . build
(cd board && pnpm exec playwright-core install webkit) >"$HEAVY_OUT/webkit.log" 2>&1 || { tail -5 "$HEAVY_OUT/webkit.log"; exit 1; }
if [ "${1:?base commit, or check}" = check ]; then cd board; HEAVY_OUT="$tmp" node e2e/t844.mjs; exit; fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t844.mjs --before
node e2e/t844.mjs
