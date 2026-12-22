#!/bin/sh
# Build the base for matched switch shots only. Flow itself is a new view.
set -eu
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive "${1:?base commit}" | tar -x -C "$base"
cd board
pnpm install --frozen-lockfile --silent
pnpm build >"$HEAVY_OUT/build.log" 2>&1 || { head -20 "$HEAVY_OUT/build.log"; exit 1; }
node e2e/t790.mjs
(cd "$base/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$HEAVY_OUT/base.log" 2>&1)
FIXTURE_DIST="$base/board/dist" node e2e/t790.mjs --before
