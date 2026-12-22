#!/bin/sh
# T843: the lanes' times checked in the browser and their frames, and the same frames on its base's build for the before ones.
#   ringmaster heavy t843-e2e --kind capture --on pc --out <dir> sh board/e2e/t843-pc.sh <base commit>
# `checks` instead of the commit: t843's, t836's, t823's and t815's checks at once, or those named after it; their frames stay off the picture budget.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?base commit, or checks}" = checks ]; then
  build . build
  cd board
  shift
  failed=
  for t in ${*:-t843 t836 t823 t815}; do # one build, the checks side by side, each with its own folder
    mkdir "$tmp/$t"
    HEAVY_OUT="$tmp/$t" node "e2e/$t.mjs" >"$tmp/$t.txt" 2>&1 & echo "$t $!" >>"$tmp/jobs"
  done
  while read -r t job; do
    wait "$job" || failed="$failed $t"
    echo "== $t"; cat "$tmp/$t.txt"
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
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t843.mjs --before & before=$!
node e2e/t843.mjs
wait $before
