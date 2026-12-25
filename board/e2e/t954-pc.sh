#!/bin/sh
# T954: Start the PM, beside main's board with no PM running, and live on the real server.
#   ringmaster heavy t954-capture --kind capture --on pc --out <dir> sh board/e2e/t954-pc.sh <main's commit> [frame …]
# `live` instead of the commit: the live run alone, no pictures. `after`: this branch's pictures alone.
set -eu
from=${1:?base commit, after or live}; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
echo "after: $(git rev-parse HEAD)"
if [ "$from" = live ]; then build . build; node board/e2e/t954-live.mjs board/dist; exit; fi
if [ "$from" = after ]; then build . build; cd board; node e2e/t954.mjs "$@"; exit; fi
echo "before: $(git rev-parse "$from")"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t954.mjs --before "$@" & old=$!
r=0
node e2e/t954.mjs "$@" || r=$?
wait $old || r=$?
exit $r
