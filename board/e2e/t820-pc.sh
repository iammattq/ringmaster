#!/bin/sh
# T820: this branch's board beside main's: In-market's checks and pictures. The two builds go side by side.
#   ringmaster heavy t820-e2e --kind capture --on pc --out <dir> sh board/e2e/t820-pc.sh <main's commit> [--check | '--only=<regexp>']
# `live` instead of the commit: the round trip on the real board server (t820-live.mjs), no pictures.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?main commit or live}" = live ]; then
  build . build
  node board/e2e/t820-live.mjs board/dist
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
node e2e/t820.mjs "$tmp/base/board/dist" ${2:+"$2"}
