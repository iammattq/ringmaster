#!/bin/sh
# T845: this branch's board beside main's: the Kanban | Flow icon tabs' checks and their pairs. The two builds go side by side.
#   ringmaster heavy t845-e2e --kind capture --on pc --out <dir> sh board/e2e/t845-pc.sh <main's commit> [--check | --after]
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
node e2e/t845.mjs "$tmp/base/board/dist" ${2:-}
