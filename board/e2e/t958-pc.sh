#!/bin/sh
# T958: the offline page, main's beside this branch's, each cause made in a browser. No board build: the worker is one file.
#   ringmaster heavy t958 --kind capture --on pc --out <dir> sh board/e2e/t958-pc.sh <main's commit> [frame,…]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
commit=${1:?base commit}; shift
echo "before: $(git rev-parse "$commit"), after: $(git rev-parse HEAD)"
git show "$commit:board/public/sw.js" >"$tmp/sw.js"
cd board
pnpm install --frozen-lockfile --silent
node e2e/t958.mjs "$tmp/sw.js" before "$HEAVY_OUT" & base=$!
node e2e/t958.mjs public/sw.js after "$HEAVY_OUT" "$@"
wait $base
