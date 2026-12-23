#!/bin/sh
# T858: an idea's chat with a reply box on every kind, and its Park option, checked, beside main's.
#   ringmaster heavy t858-e2e --kind capture --on pc --out <dir> sh board/e2e/t858-pc.sh [main's commit, for the before frames too, or ""] [--shots option,used]
set -eu
from=${1:-}
[ $# -eq 0 ] || shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ -n "$from" ]; then
  mkdir "$tmp/base"
  git archive "$from" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ -z "$from" ] || wait $base
cd board
if [ -n "$from" ]; then FIXTURE_DIST="$tmp/base/board/dist" node e2e/t858.mjs --before "$@" & base=$!; fi
node e2e/t858.mjs "$@"
[ -z "$from" ] || wait $base
