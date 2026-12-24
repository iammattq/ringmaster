#!/bin/sh
# T899: the chat's waiting line, <commit>'s board and server beside this branch's, from this branch's script on both.
#   ringmaster heavy t899-capture --kind capture --on pc --out <dir> sh board/e2e/t899-pc.sh <the commit before> [--only chat|dialog]
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
[ -d node_modules ] && ln -s "$PWD/node_modules" "$tmp/base/node_modules"
build "$tmp/base" base & base=$!
build . build
wait $base
r=0
node board/e2e/t899.mjs "$tmp/base" --before "$@" & old=$!
node board/e2e/t899.mjs . "$@" || r=$?
wait $old || r=$?
exit $r
