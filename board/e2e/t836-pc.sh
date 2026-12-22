#!/bin/sh
# T836: this branch's red lanes checked in the browser and their frames, and the same frames on main's build for the before ones.
#   ringmaster heavy t836-e2e --kind capture --on pc --out <dir> sh board/e2e/t836-pc.sh <main's commit>
# `t836` instead of the commit: the checks alone, with only the pictures named after it (peek-dark-390), if any.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?main commit, or t836}" = t836 ]; then
  build . build
  cd board
  HEAVY_OUT="${HEAVY_OUT:-$tmp}" node e2e/t836.mjs "--frames=${2:-}"
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t836.mjs --before & before=$!
node e2e/t836.mjs
wait $before
