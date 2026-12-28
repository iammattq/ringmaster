#!/bin/sh
# T1083: this branch's board beside main's: a report in plain words, its checks and pictures, then t820's own checks. The two
# builds go side by side.  ringmaster heavy t1083-web --kind capture --on pc --out <dir> sh board/e2e/t1083-pc.sh <main's commit> [--check | --after=held,list]
# The round trip on the real board server, with its clip: sh board/e2e/t820-pc.sh live
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "${1:?main commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
node e2e/t820.mjs "$tmp/base/board/dist" --check >"$tmp/t820.log" 2>&1 & old=$!
rc=0
node e2e/t1083.mjs "$tmp/base/board/dist" ${2:+"$2"} || rc=1
wait $old || rc=1
cat "$tmp/t820.log"
exit $rc
