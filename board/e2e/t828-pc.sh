#!/bin/sh
# T828: this branch's lane taps checked in the browser and their frames, and the same presses on main's build for the before ones.
#   ringmaster heavy t828-e2e --kind capture --on pc --out <dir> sh board/e2e/t828-pc.sh <main's commit>
# `live` instead of the commit: the round trip on the real board server (t828-live.mjs), no pictures.
# `checks` instead of the commit: t828's and the older map checks that open a card, side by side on one build, or those
# named after it; their frames stay off the picture budget.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?main commit, live or checks}" = live ]; then
  build . build
  node board/e2e/t828-live.mjs board/dist
  exit
fi
if [ "$1" = checks ]; then
  build . build
  cd board
  shift
  failed=
  for t in ${*:-t828 t836 t843 t823 t815 t794}; do
    mkdir "$tmp/$t"
    HEAVY_OUT="$tmp/$t" node "e2e/$t.mjs" >"$tmp/$t.txt" 2>&1 & echo "$t $!" >>"$tmp/jobs"
  done
  while read -r t job; do
    wait "$job" || failed="$failed $t"
    echo "== $t"; tail -40 "$tmp/$t.txt"
  done <"$tmp/jobs"
  [ -z "$failed" ] || { echo "failed:$failed"; exit 1; }
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t828.mjs --before & before=$!
node e2e/t828.mjs
wait $before
