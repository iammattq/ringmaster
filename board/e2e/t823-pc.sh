#!/bin/sh
# T823: this branch's Flow checks and after frames, and the same script on its base's build for the before frames, side by side.
#   ringmaster heavy t823-e2e --kind capture --on pc --out <dir> sh board/e2e/t823-pc.sh 1bc67a89
# `t815`, `t794`, `t790`, `t808` or `t824` (its board in T824_LIVE_B64, see t824-pc.sh) instead of the commit: that card's own checks on this branch, its frames kept off the picture budget; `t794 390` for one size.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
case "${1:?base commit, t815, t794, t790, t808 or t824}" in t815|t794|t790|t808|t824)
  build . build
  cd board
  mkdir -p "$tmp/frames"
  HEAVY_OUT="$tmp" node "e2e/$1.mjs" "$tmp/frames" dist after ${2:-} # t808 reads its folder and build from the arguments
  exit;;
esac
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t823.mjs --before & before=$!
node e2e/t823.mjs
wait $before
