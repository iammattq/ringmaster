#!/bin/sh
# T1089: Queued's caption on main's build (the before frames) and this branch's (after), checked. The two builds go side by side.
#   ringmaster heavy t1089-web --kind capture --on pc --out <dir> sh board/e2e/t1089-pc.sh <main's commit>
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "${1:?main commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
echo "before: $(git rev-parse "$1")  after: $(git rev-parse HEAD)"
cd board
node e2e/t1089.mjs "$tmp/base"
