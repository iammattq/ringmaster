#!/bin/sh
# T848: this branch's board beside main's: Build and Deploy opens on Flow, its checks and the pairs. The two builds go side by side.
#   ringmaster heavy t848-e2e --kind capture --on pc --out <dir> sh board/e2e/t848-pc.sh <main's commit> [--check]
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
node e2e/t848.mjs "$tmp/base/board/dist" ${2:-}
