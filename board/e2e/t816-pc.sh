#!/bin/sh
# T816: this branch's Flow checks and after frames, and the same script on its base's build for the before frames.
#   ringmaster heavy t816-e2e --kind capture --on pc --out <dir> sh board/e2e/t816-pc.sh 19ccc987
# `t823`, `t815`, `t794`, `t790` or `t808` instead of the commit: that card's own checks on this branch, its frames kept off
# the picture budget; `t816` this card's the same way.
# `<commit> --frames=top-390,…` takes only those frames, on both sides.
set -eu
case "${1:?base commit, t816, t823, t815, t794, t790 or t808}" in t815|t794|t790|t808) exec sh board/e2e/t823-pc.sh "$@"; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
if [ "$1" = t816 ] || [ "$1" = t823 ]; then
  build . build
  cd board
  HEAVY_OUT="$tmp" node "e2e/$1.mjs"
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t816.mjs --before ${2:-}
node e2e/t816.mjs ${2:-}
