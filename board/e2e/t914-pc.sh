#!/bin/sh
# T914: a rule's hold as painted on the kanban, in its dialog and on the Flow map, on this branch and on its base.
#   ringmaster heavy t914-capture --kind capture --on pc --out <dir> sh board/e2e/t914-pc.sh <main's commit> [frames]
# `preview`: the page for the designer's phone, in <dir>/site: this commit's sample build on t914.mjs's board, with the
# same colour checks run on it and no pictures.
# `after` instead of the commit: this tree alone. `frames`: the pictures to take (board-dark-1440,…), or `none`.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
from=${1:?main commit, or after}
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "$from" = preview ]; then
  mkdir "$tmp/tree"; git archive HEAD | tar -x -C "$tmp/tree"
  (cd "$tmp/tree/board" && pnpm install --frozen-lockfile --silent && node e2e/t914.mjs "--state=$tmp/tree/board/e2e/fixture/state.json" && pnpm build:sample) >"$tmp/preview.log" 2>&1 || { tail -30 "$tmp/preview.log"; exit 1; }
  mkdir -p "$HEAVY_OUT/site"; cp -r "$tmp/tree/board/dist-sample/." "$HEAVY_OUT/site/"
  cd "$tmp/tree/board"
  FIXTURE_DIST=dist-sample node e2e/t914.mjs --frames=none; exit
fi
if [ "$from" != after ]; then
  mkdir "$tmp/base"
  git archive "$from" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ "$from" = after ] || wait $base
cd board
r=0
[ "$from" = after ] || { FIXTURE_DIST="$tmp/base/board/dist" node e2e/t914.mjs --before ${2:+"--frames=$2"} & old=$!; }
node e2e/t914.mjs ${2:+"--frames=$2"} || r=$?
[ "$from" = after ] || wait $old || r=$?
exit $r
