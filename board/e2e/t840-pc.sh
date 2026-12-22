#!/bin/sh
# T840: this branch's PM log checks and after frames; given main's commit, the same script on its build too, for
# the before frames. The two builds, then the two runs, go side by side.
#   ringmaster heavy t840-e2e --kind capture --on pc --out <dir> sh board/e2e/t840-pc.sh [main's commit (one the PC has: the branch point), or '']
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ -n "${1:-}" ]; then
  mkdir "$tmp/base"
  git archive "$1" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
[ -z "${1:-}" ] || wait $base
cd board
if [ -n "${1:-}" ]; then FIXTURE_DIST="$tmp/base/board/dist" node e2e/t840.mjs --before & base=$!; fi
node e2e/t840.mjs
[ -z "${1:-}" ] || wait $base
