#!/bin/sh
# T874: sending from the reader, beside main's board, from this branch's script on both.
#   ringmaster heavy t874-capture --kind capture --on pc --out <dir> sh board/e2e/t874-pc.sh <main's commit> [--shots box,sent-390]
# `preview`: the page for the designer's phone, in <dir>/site (t874-preview.mjs), and a check of it.
# `after`: this tree's frames alone. `live`: the round trip on the real board server (t874-live.mjs), its pictures as live-*.png.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = preview ]; then
  mkdir "$tmp/tree"; git archive HEAD | tar -x -C "$tmp/tree"
  node board/e2e/t874-preview.mjs prepare "$tmp/tree"
  (cd "$tmp/tree/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample) >"$tmp/preview.log" 2>&1 || { tail -30 "$tmp/preview.log"; exit 1; }
  node board/e2e/t874-preview.mjs finish "$tmp/tree" "$tmp/tree/board/dist-sample"
  mkdir -p "$HEAVY_OUT/site"; cp -r "$tmp/tree/board/dist-sample/." "$HEAVY_OUT/site/"
  node board/e2e/t874-preview-check.mjs "$HEAVY_OUT/site"; exit
fi
if [ "$from" = live ]; then build . build; node board/e2e/t874-live.mjs board/dist; exit; fi
if [ "$from" != after ]; then
  echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
  mkdir "$tmp/base"
  git archive "$from" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ "$from" = after ] || wait $base
cd board
r=0
if [ "$from" != after ]; then FIXTURE_DIST="$tmp/base/board/dist" node e2e/t874.mjs --before "$@" & old=$!; fi
node e2e/t874.mjs "$@" || r=$?
[ "$from" = after ] || wait $old || r=$?
exit $r
