#!/bin/sh
# T1006: Settings' phones with their notifications, the befores of the commit given and this tree's afters in one job:
#   ringmaster heavy t1006-capture --kind capture --on pc --out <dir> sh board/e2e/t1006-pc.sh <the commit before>
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
echo "before: $(git rev-parse "$1"), after: $(git rev-parse HEAD)"
mkdir "$tmp/before"
git archive "$1" | tar -x -C "$tmp/before"
build "$tmp/before"
build .
cd board
node e2e/t1006.mjs "$tmp/before"
node e2e/t1006.mjs
