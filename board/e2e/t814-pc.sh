#!/bin/sh
# T814: For you as a yellow button. Run on the PC from the root, with main's commit: builds main's board and this tree's,
# then board/e2e/t814.mjs checks and shoots both. Frames land in $HEAVY_OUT.
set -eu
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive "$1" board core | tar -x -C "$base"
build() { (cd "$1" && pnpm install --frozen-lockfile --silent && pnpm build) >"$2" 2>&1 || { tail -30 "$2"; return 1; }; }
build "$base/board" "$base/main.log" & main=$!
build board "$base/head.log"
wait "$main"
node board/e2e/t814.mjs "$base/board/dist" ${2:-}
