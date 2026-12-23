#!/bin/sh
# T852: a real board read by main and by this branch, each on its own build.
#   ringmaster heavy t852-e2e --kind capture --on pc --out <dir> sh board/e2e/t852-pc.sh <main's commit> <before.json> <after.json>  (paths from board/)
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
node e2e/t852.mjs "$tmp/base/board/dist" "$2" "$3"
