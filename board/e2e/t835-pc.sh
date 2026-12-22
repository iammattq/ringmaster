#!/bin/sh
# T835: this branch's check of Prod's node and its after frames, and the same script on its base's build for the before frames.
#   ringmaster heavy t835-e2e --kind capture --on pc --out <dir> sh board/e2e/t835-pc.sh 860af2c1
# The frames come back only when both sides pass. `check` in the base's place: this side's checks alone, no frames.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
if [ "${1:?base commit, or check}" != check ]; then
  mkdir "$tmp/base"
  git archive "$1" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
if [ "$1" != check ]; then wait $base; fi
keep="$HEAVY_OUT" HEAVY_OUT="$tmp/frames"
export HEAVY_OUT
mkdir "$HEAVY_OUT"
cd board
ls ~/.cache/ms-playwright 2>/dev/null | grep webkit >/dev/null || pnpm exec playwright-core install webkit
if [ "$1" = check ]; then node e2e/t835.mjs; exit; fi
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t835.mjs --before & before=$!
after=0
node e2e/t835.mjs || after=$?
wait $before
[ $after = 0 ] && cp "$HEAVY_OUT"/*.png "$keep"
