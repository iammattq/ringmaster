#!/bin/sh
# T847: this branch's dependency lines checked in the browser and their frames, and the same frames on its base's build for the before ones.
#   ringmaster heavy t847-e2e --kind capture --on pc --out <dir> sh board/e2e/t847-pc.sh <base commit> [frames]
# `t847` instead of the commit: the checks alone, with only the pictures named after it (map-dark-1440,queued-dark-1440), if any.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?base commit, or t847}" = t847 ]; then
  build . build
  cd board
  HEAVY_OUT="${HEAVY_OUT:-$tmp}" node e2e/t847.mjs "--frames=${2:-}"
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t847.mjs --before ${2:+"--frames=$2"} & before=$!
node e2e/t847.mjs ${2:+"--frames=$2"}
wait $before
