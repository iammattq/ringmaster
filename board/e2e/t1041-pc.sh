#!/bin/sh
# T1041: what a published page's script can do to the board, on the tree before and on this one.
#   ringmaster heavy t1041-pages --kind capture --on pc --out <dir> sh board/e2e/t1041-pc.sh [<the commit before>]
# Without a commit: this tree alone, as it should be.
set -eu
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ $# -gt 0 ]; then mkdir "$tmp/base"; git archive "$1" | tar -x -C "$tmp/base"; build "$tmp/base" base & base=$!; fi
build . now
r=0
if [ $# -gt 0 ]; then wait $base; echo "BEFORE $1"; node board/e2e/t1041.mjs "$tmp/base" before || r=$?; [ "${2:-}" = only ] && exit $r; echo; echo "AFTER"; fi
node board/e2e/t1041.mjs . after || r=$?
exit $r
