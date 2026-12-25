#!/bin/sh
# T1000: Settings with the iPhone app among the approved phones, main's befores and this tree's afters in one job:
#   ringmaster heavy t1000-capture --kind capture --on pc --out <dir> sh board/e2e/t1000-pc.sh <main's commit>
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
echo "before: $(git rev-parse "$1"), after: $(git rev-parse HEAD)"
mkdir "$tmp/main"
git archive "$1" | tar -x -C "$tmp/main"
build "$tmp/main"
build .
cd board
node e2e/t1000.mjs "$tmp/main"
node e2e/t1000.mjs
