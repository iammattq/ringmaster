#!/bin/sh
# Build the board, then exercise its Flow map (t790.mjs).
set -eu
cd board
pnpm install --frozen-lockfile --silent
pnpm build >"$HEAVY_OUT/build.log" 2>&1 || { head -20 "$HEAVY_OUT/build.log"; exit 1; }
node e2e/t790.mjs
