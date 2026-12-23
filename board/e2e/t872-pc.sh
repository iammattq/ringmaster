#!/bin/sh
# T872: the prototype's card and side threads, beside the base's board, from this branch's script on both.
#   ringmaster heavy t872-capture --kind capture --on pc --out <dir> sh board/e2e/t872-pc.sh <the base's commit> [--shots card,look-402]
# `after`: this branch's frames alone. `live`: verdicts, side threads and the jump on the real board server (t872-live.mjs).
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t872-live.mjs board/dist "$@"; exit; fi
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
if [ "$from" != after ]; then FIXTURE_DIST="$tmp/base/board/dist" node e2e/t872.mjs --before "$@" & old=$!; fi
node e2e/t872.mjs "$@" || r=$?
[ "$from" = after ] || wait $old || r=$?
exit $r
