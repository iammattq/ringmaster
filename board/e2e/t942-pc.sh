#!/bin/sh
# T942: cards over time and across a step report on the Flow map, on the base's build (the before frames) and this branch's (after), checked.
#   ringmaster heavy t942-capture --kind capture --on pc --out <dir> sh board/e2e/t942-pc.sh <base commit> [picture…]
# `sample` instead of the commit: the sample board, in $HEAVY_OUT/site, to publish.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm "${3:-build}") >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
commit=${1:?base commit, or sample}; shift
if [ "$commit" = sample ]; then
  build . sample build:sample
  cp -r board/dist-sample "$HEAVY_OUT/site"
  echo "sample: $(git rev-parse HEAD)"
  exit
fi
mkdir "$tmp/base"
git archive "$commit" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
echo "before: $(git rev-parse "$commit")  after: $(git rev-parse HEAD)"
cd board
node e2e/t942.mjs "$tmp/base/board/dist" "$@"
