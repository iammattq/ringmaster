#!/bin/sh
# T870: the folded chat, a kept line, This idea's topics and the cards' names, beside T868's board, from this branch's script on both.
#   ringmaster heavy t870-capture --kind capture --on pc --out <dir> sh board/e2e/t870-pc.sh <T868's commit> [--shots fold,kept-402]
# `live`: keeping lines on the real board server (t870-live.mjs), its pictures as live-*.png in <dir>.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t870-live.mjs board/dist; exit; fi
if [ "$from" != t870 ]; then
  echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
  mkdir "$tmp/base"
  git archive "$from" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ "$from" = t870 ] || wait $base
cd board
r=0
if [ "$from" != t870 ]; then FIXTURE_DIST="$tmp/base/board/dist" node e2e/t870.mjs --before "$@" & old=$!; fi
node e2e/t870.mjs "$@" || r=$?
[ "$from" = t870 ] || wait $old || r=$?
exit $r
