#!/bin/sh
# T955: a Ringmaster with no projects, main's board beside this branch's, each served by its own core/board/server.mjs.
#   ringmaster heavy t955-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t955-pc.sh <main's commit>
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
commit=${1:?base commit}
echo "before: $(git rev-parse "$commit")"
echo "after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$commit" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
bad=0
build . build || bad=1
wait $base || bad=1
[ $bad = 0 ]
cd board
node e2e/t955.mjs "$tmp/base" before & before=$!
node e2e/t955.mjs "$(cd .. && pwd)" after || bad=1
wait $before || bad=1
exit $bad
