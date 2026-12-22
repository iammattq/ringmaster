#!/bin/sh
# T841: an opened run's numbered steps, on the base's build (the before frames) and this branch's (the after frames), checked.
#   ringmaster heavy t841-e2e --kind capture --on pc --out <dir> sh board/e2e/t841-pc.sh <base commit> [where plain one]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "${1:?base commit}" | tar -x -C "$tmp/base"
shift
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
node e2e/t841.mjs "$tmp/base/board/dist" "$@"
