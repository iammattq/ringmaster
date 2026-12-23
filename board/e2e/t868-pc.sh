#!/bin/sh
# T868: a chat you can read, beside T866's, from this branch's script on both.
#   ringmaster heavy t868-capture --kind capture --on pc --out <dir> sh board/e2e/t868-pc.sh <T866's commit> [--shots chat,menu-402]
# `t868` instead of the commit: this branch alone (add `--check` for the checks with no pictures).
# `live`: card 17's table and the round trip on the real board server (t868-live.mjs), no pictures.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t868-live.mjs board/dist; exit; fi
if [ "$from" != t868 ]; then
  mkdir "$tmp/base"
  git archive "$from" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ "$from" = t868 ] || wait $base
cd board
r=0
if [ "$from" != t868 ]; then FIXTURE_DIST="$tmp/base/board/dist" node e2e/t868.mjs --before "$@" & old=$!; fi
node e2e/t868.mjs "$@" || r=$?
[ "$from" = t868 ] || wait $old || r=$?
exit $r
