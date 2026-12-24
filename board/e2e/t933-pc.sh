#!/bin/sh
# T933: every button in a prototype's look dialog and in a chat with its card up, tapped, beside <commit>'s board.
#   ringmaster heavy t933-capture --kind capture --on pc --out <dir> sh board/e2e/t933-pc.sh <the commit before>
# `now` instead of the commit: this branch's list alone, failing on nothing. `after`: this branch alone, its pictures named after. `live`: presses on the real server (t933-live.mjs).
# `sample`: the sample board with this case added to a throwaway copy, pressed (t933-sample.mjs), in $HEAVY_OUT/site, to publish.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t933-live.mjs board/dist "$@"; exit; fi
if [ "$from" = sample ]; then
  mkdir "$tmp/site"; git archive HEAD | tar -x -C "$tmp/site"
  node board/e2e/t933-sample.mjs prepare "$tmp/site"
  (cd "$tmp/site/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample) >"$tmp/sample.log" 2>&1 || { tail -30 "$tmp/sample.log"; exit 1; }
  node board/e2e/t933-sample.mjs press "$tmp/site/board/dist-sample"
  cp -r "$tmp/site/board/dist-sample" "$HEAVY_OUT/site"
  echo "sample: $(git rev-parse HEAD)"
  exit
fi
if [ "$from" = after ]; then build . build; cd board; node e2e/t933.mjs "$@"; exit; fi
if [ "$from" = now ]; then build . build; cd board; node e2e/t933.mjs --before "$@"; exit; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t933.mjs --before "$@" & old=$!
r=0
node e2e/t933.mjs "$@" || r=$?
wait $old || r=$?
exit $r
