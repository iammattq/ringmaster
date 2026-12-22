#!/bin/sh
# T833: this branch's moving cards checked frame by frame, their strips, and the same moves on its base's build for the before strips.
#   ringmaster heavy t833-e2e --kind capture --on pc --out <dir> sh board/e2e/t833-pc.sh e33bccec
# `t833` instead of the commit: the checks alone, no pictures.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?base commit, or t833}" = t833 ]; then
  build . build
  cd board
  HEAVY_OUT="$tmp" node e2e/t833.mjs --check
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t833.mjs --before & before=$!
node e2e/t833.mjs
wait $before
