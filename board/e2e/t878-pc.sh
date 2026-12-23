#!/bin/sh
# T878: this branch's board beside main's: Arrange's checks, its pairs and the timed drags. The two builds go side by side.
#   ringmaster heavy t878-e2e --kind capture --on pc --out <dir> sh board/e2e/t878-pc.sh <main's commit> [before|after|both|check|retake|trace]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mode=${2:-both}
base=; mine=
if [ "$mode" != after ] && [ "$mode" != check ] && [ "$mode" != retake ]; then
  mkdir "$tmp/base"
  git archive "$1" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
if [ "$mode" != before ]; then build . build & mine=$!; else (cd board && pnpm install --frozen-lockfile --silent) & mine=$!; fi
[ -z "$base" ] || wait "$base"
wait "$mine"
cd board
node e2e/t878.mjs "$tmp/base/board/dist" "$mode"
