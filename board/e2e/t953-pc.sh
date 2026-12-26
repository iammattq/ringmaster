#!/bin/sh
# T953: every way back to the Ideas list, then a press on a card, on <commit>'s board and on this branch's.
#   ringmaster heavy t953-capture --kind capture --on pc --out <dir> sh board/e2e/t953-pc.sh <the commit before>
# `live` instead of the commit: the round trip on the real board server and on the sample board (t953-live.mjs), the sample
# left in $HEAVY_OUT/site to publish.
# `now` instead of the commit: this tree alone, failing on nothing.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then
  build . build
  (cd board && pnpm build:sample) >"$tmp/sample.log" 2>&1 || { tail -30 "$tmp/sample.log"; exit 1; }
  node board/e2e/t953-live.mjs board/dist board/dist-sample
  cp -r board/dist-sample "$HEAVY_OUT/site"; echo "sample: $(git rev-parse HEAD)"
  exit
fi
if [ "$from" = now ]; then build . build; cd board; node e2e/t953.mjs --before "$@"; exit; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t953.mjs --before "$@" & old=$!
r=0
node e2e/t953.mjs "$@" || r=$?
wait $old || r=$?
exit $r
