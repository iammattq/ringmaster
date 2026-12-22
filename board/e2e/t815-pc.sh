#!/bin/sh
# T815: this branch's Flow checks and after frames, and the same script on main's build for the before frames, side by side.
#   ringmaster heavy t815-e2e --kind capture --on pc --out <dir> sh board/e2e/t815-pc.sh f07db46d ["<frame>-<width> …"]
# `t815`, `t794`, `t790` or `t808` instead of the commit: that card's own checks on this branch, its frames kept off the picture budget.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
case "${1:?base commit, t815, t794, t790 or t808}" in t815|t794|t790|t808)
  build . build
  cd board
  HEAVY_OUT="$tmp" node "e2e/$1.mjs" "$tmp/frames" dist after # t808 reads its folder and build from the arguments
  exit;;
esac
mkdir "$tmp/base"
if [ -n "${2:-}" ]; then export FRAMES="$2"; fi
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t815.mjs --before & before=$!
node e2e/t815.mjs
wait $before
