#!/bin/sh
# T1030: this branch's board built beside <commit>'s, then the live check, the pictures of both and the clip (t1030.mjs).
#   ringmaster heavy t1030-capture --kind capture --on pc --out <dir> sh board/e2e/t1030-pc.sh <the commit before> [--shots list-390-dark] [--no-clip] [--no-check]
# `live` instead of the commit: one idea all the way with the real agent, no pictures. `check`: the live check alone.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
case $from in
  live) build . build; node board/e2e/t1030.mjs . --live "$@"; exit;;
  check) build . build; HEAVY_OUT= node board/e2e/t1030.mjs . "$@"; exit;;
esac
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
(cd "$tmp/base" && pnpm install --frozen-lockfile --silent >/dev/null 2>&1 || true)
r=0
node board/e2e/t1030.mjs "$tmp/base" --before "$@" & old=$!
node board/e2e/t1030.mjs . "$@" || r=$?
wait $old || r=$?
exit $r
