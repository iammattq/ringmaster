#!/bin/sh
# T784: the frames of a taken card nobody is on, before (main's build and its own rules) and after.
#   ringmaster heavy t784-e2e --kind capture --on pc --out <dir> sh board/e2e/t784-pc.sh <main's commit> [1440|390]
# `after` for the commit: only this branch's frames.
# The two builds are separate folders, so they run at the same time; each build typechecks the board first.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?main commit, or after}" = after ]; then
  build . build
  echo "built (tsc clean)"
  cd board
  T784_WIDTH="${2:-}" exec node e2e/t784.mjs
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait "$base"
echo "both built (tsc clean)"
cd board
export T784_WIDTH="${2:-}"
FIXTURE_BASE="$tmp/base" node e2e/t784.mjs --before & first=$!
node e2e/t784.mjs
wait "$first"
