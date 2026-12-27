#!/bin/sh
# T1048: this branch's board built beside <commit>'s, then the live checks and the pictures of both (t1048.mjs).
#   ringmaster heavy t1048-capture --kind capture --on pc --out <dir> sh board/e2e/t1048-pc.sh <the commit before>
# `check` instead of the commit: the live checks alone, no pictures. `after`: the checks and this branch's pictures.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = check ]; then build . build; HEAVY_OUT= node board/e2e/t1048.mjs . "$@"; exit; fi
if [ "$from" = after ]; then build . build; node board/e2e/t1048.mjs . "$@"; exit; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
r=0
node board/e2e/t1048.mjs "$tmp/base" --before "$@" & old=$!
node board/e2e/t1048.mjs . "$@" || r=$?
wait $old || r=$?
exit $r
