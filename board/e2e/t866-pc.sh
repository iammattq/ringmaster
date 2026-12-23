#!/bin/sh
# T866: Ideas in two panels, beside main's, from this branch's script on both.
#   ringmaster heavy t866-capture --kind capture --on pc --out <dir> sh board/e2e/t866-pc.sh <main's commit> [--shots open,list]
# `t866` instead of the commit: this branch alone (add `--check` for the checks with no pictures).
# Before main's commit, `before-only`: main's side alone, this branch's pictures left as they are.
# `live`: the round trip on the real board server (t866-live.mjs), no pictures.
set -eu
only=; [ "$1" != before-only ] || { only=1; shift; }
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t866-live.mjs board/dist; exit; fi
if [ "$from" != t866 ]; then
  mkdir "$tmp/base"
  git archive "$from" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ "$from" = t866 ] || wait $base
cd board
[ "$from" = t866 ] || FIXTURE_DIST="$tmp/base/board/dist" node e2e/t866.mjs --before "$@" & old=$!
r=0; [ -n "$only" ] || node e2e/t866.mjs "$@" || r=$?
wait $old || r=$?
exit $r
