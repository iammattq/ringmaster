#!/bin/sh
# T829: this branch's build and its base's, compared element by element, with a before and after picture of each screen.
#   ringmaster heavy t829-e2e --kind capture --on pc --out <dir> sh board/e2e/t829-pc.sh 3f389a78 [--check: no pictures]
# `flow` after the base: the Flow map's step (t829-flow.mjs), with a base that has the rest of the board's already.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "${1:?base commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
script=t829
if [ "${2:-}" = flow ]; then script=t829-flow; shift; fi
node "e2e/$script.mjs" "$tmp/base/board/dist" ${2:-}
