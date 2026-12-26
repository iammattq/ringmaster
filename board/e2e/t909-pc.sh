#!/bin/sh
# T909, T1027: the Ideas list, where an idea stays Active until the designer's Done, beside <commit>'s board, from this
# branch's script on both.
#   ringmaster heavy t909-capture --kind capture --on pc --out <dir> sh board/e2e/t909-pc.sh <the commit before> [--shots list-390]
# `live <commit>`: the live check alone (t909-live.mjs), <commit>'s page on this server for the tab left open since before.
# `sample`: the sample board with the made-up ideas (t909-sample.mjs) added to a throwaway copy, in $HEAVY_OUT/site.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm "${3:-build}") >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = sample ]; then
  mkdir "$tmp/site"
  git archive HEAD | tar -x -C "$tmp/site"
  node board/e2e/t909-sample.mjs "$tmp/site/board/src/sample-data.ts"
  build "$tmp/site" sample build:sample
  cp -r "$tmp/site/board/dist-sample" "$HEAVY_OUT/site"
  echo "sample: $(git rev-parse HEAD)"
  exit
fi
only=''
if [ "$from" = live ]; then only=live; from=$1; shift; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
r=0
build . head || r=1
wait $base || r=1
[ $r = 0 ] || exit 1
if [ "$only" = live ]; then
  node board/e2e/t909-live.mjs board/dist & new=$!
  node board/e2e/t909-live.mjs "$tmp/base/board/dist" --old || r=1
  wait $new || r=1
  exit $r
fi
cd board
FIXTURE_DIST="$tmp/base/board/dist" T909_CORE="$tmp/base/core" node e2e/t909.mjs --before "$@" & old=$!
node e2e/t909.mjs "$@" || r=1
wait $old || r=1
exit $r
