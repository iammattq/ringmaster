#!/bin/sh
# T909: the Ideas list with an idea being built and one waiting for Reviewed, beside <commit>'s board, from this branch's
# script on both.
#   ringmaster heavy t909-capture --kind capture --on pc --out <dir> sh board/e2e/t909-pc.sh <the commit before> [--shots list-402]
# `live` instead of the commit: Proceed to Reviewed and back on the real board server (t909-live.mjs).
# `sample`: the sample board with those two ideas added to a throwaway copy, in $HEAVY_OUT/site, to publish.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm "${3:-build}") >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t909-live.mjs board/dist "$@"; exit; fi
if [ "$from" = sample ]; then
  mkdir "$tmp/site"
  git archive HEAD | tar -x -C "$tmp/site"
  node board/e2e/t909-sample.mjs "$tmp/site/board/src/sample-data.ts"
  build "$tmp/site" sample build:sample
  cp -r "$tmp/site/board/dist-sample" "$HEAVY_OUT/site"
  echo "sample: $(git rev-parse HEAD)"
  exit
fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
r=0
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t909.mjs --before "$@" & old=$!
node e2e/t909.mjs "$@" || r=$?
wait $old || r=$?
exit $r
