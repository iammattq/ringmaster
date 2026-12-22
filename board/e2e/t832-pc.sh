#!/bin/sh
# T832: an item's text as Markdown, on the base's build (the before frames) and this branch's (the after frames), checked.
#   ringmaster heavy t832-e2e --kind capture --on pc --out <dir> sh board/e2e/t832-pc.sh <base commit>
# After the commit: `check` runs the checks and keeps no frames; names (look-390 card-1440 …) keep only
# those pairs, for a round with room for few pictures. Every check runs either way.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
mkdir "$tmp/base"
git archive "${1:?base commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
out=$HEAVY_OUT
shift
[ $# = 0 ] || { mkdir "$tmp/frames"; export HEAVY_OUT="$tmp/frames"; }
node e2e/t832.mjs "$tmp/base/board/dist"
[ "${1:-}" = check ] || for f; do cp "$tmp/frames/$f-before.png" "$tmp/frames/$f-after.png" "$out/"; done
