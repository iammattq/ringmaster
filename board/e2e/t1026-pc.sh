#!/bin/sh
# T1026: the Ideas list with a study under an idea, on <commit>'s board and on this branch's (t1026.mjs, the same script both times).
#   ringmaster heavy t1026-capture --kind capture --on pc --out <dir> sh board/e2e/t1026-pc.sh <the commit before>
set -eu
from=$1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
# the rows first, so a wrong sample stops before the builds
(cd board && T1026_CORE="$tmp/base/core" node e2e/t1026.mjs --before --rows && node e2e/t1026.mjs --rows)
build "$tmp/base" base & base=$!
ok=0; build . head || ok=1
wait $base || ok=1
[ $ok = 0 ] || exit 1
cd board
FIXTURE_DIST="$tmp/base/board/dist" T1026_CORE="$tmp/base/core" node e2e/t1026.mjs --before
node e2e/t1026.mjs
