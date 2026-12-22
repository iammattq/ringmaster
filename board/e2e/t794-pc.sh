#!/bin/sh
# T794: this branch's Flow checks and after frames, then the same script on main's build for the before frames.
#   ringmaster heavy t794-e2e --kind capture --on pc --out <dir> sh board/e2e/t794-pc.sh 6985ab4d
set -eu
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive "${1:?base commit}" | tar -x -C "$base"
cd board
pnpm install --frozen-lockfile --silent
pnpm build >"$HEAVY_OUT/build.log" 2>&1 || { head -20 "$HEAVY_OUT/build.log"; exit 1; }
node e2e/t794.mjs
# T790's own checks, its frames kept off the picture budget
frames=$(mktemp -d)
HEAVY_OUT="$frames" node e2e/t790.mjs
rm -rf "$frames"
(cd "$base/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$HEAVY_OUT/base.log" 2>&1)
FIXTURE_DIST="$base/board/dist" node e2e/t794.mjs --before
