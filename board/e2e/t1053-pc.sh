#!/bin/sh
# T1053: this branch's board built beside <commit>'s, then one run of t1053.mjs on each: the presses, and the pictures of both.
#   ringmaster heavy t1053-capture --kind capture --on pc --out <dir> sh board/e2e/t1053-pc.sh <the commit before>
# `check` instead of the commit: this branch's presses alone, no pictures.
set -eu
from=$1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = check ]; then build . build; HEAVY_OUT='' node board/e2e/t1053.mjs .; exit; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
r=0
node board/e2e/t1053.mjs "$tmp/base" --before & old=$!
node board/e2e/t1053.mjs . || r=$?
wait $old || r=$?
exit $r
