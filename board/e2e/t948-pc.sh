#!/bin/sh
# T948: Knowledge's domains, beside main's board, and the page to look at on a phone. <dir> holds data.json (t948.mjs says what).
#   ringmaster heavy t948-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t948-pc.sh <main's commit> [frame,…]
# `sample` instead of the commit: the sample board with those documents, in <dir>/site, to publish.
# `after` instead of it: this branch's pictures alone.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm "${3:-build}") >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
commit=${1:?base commit, after or sample}; shift
echo "after: $(git rev-parse HEAD)"
if [ "$commit" = sample ]; then
  build . sample build:sample
  rm -rf "$HEAVY_OUT/site"; cp -r board/dist-sample "$HEAVY_OUT/site"
  node board/e2e/t948-preview.mjs "$HEAVY_OUT/data.json" "$HEAVY_OUT/site"; exit
fi
if [ "$commit" != after ]; then
  echo "before: $(git rev-parse "$commit")"
  mkdir "$tmp/base"
  git archive "$commit" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
cd board
[ "$commit" = after ] || { wait $base; node e2e/t948.mjs "$tmp/base/board/dist" before "$@"; }
node e2e/t948.mjs dist after "$@"
