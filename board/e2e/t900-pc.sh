#!/bin/sh
# T900: the idea chat's model picker, New chat, bigger send arrow and no For you, beside <commit>'s board, from this
# branch's script on both.
#   ringmaster heavy t900-capture --kind capture --on pc --out <dir> sh board/e2e/t900-pc.sh <the commit before> [--shots chat,picker-402]
# `live` instead of the commit: a reply on a picked model with the real agent, on the real board server (t900-live.mjs).
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = live ]; then build . build; node board/e2e/t900-live.mjs board/dist "$@"; exit; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
r=0
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t900.mjs --before "$@" & old=$!
node e2e/t900.mjs "$@" || r=$?
wait $old || r=$?
exit $r
