#!/bin/sh
# T863: the board on Levain v0.19.0 beside main's, every frame a pair, and every other screen compared unphotographed.
#   ringmaster heavy t863-capture --kind capture --on pc --out <dir> sh board/e2e/t863-pc.sh <main's commit> [--shots task,park]
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
BEFORE_DIST="$tmp/base/board/dist" node e2e/t863.mjs "$@"
