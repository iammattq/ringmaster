#!/bin/sh
# T1041: old pages before and after, on the PC: <out> holds pages.tar, a copy of the published pages.
#   ringmaster heavy t1041-old --kind capture --on pc --out <dir> --resume sh board/e2e/t1041-old.sh <the commit before> [every nth] [names to picture]
set -eu
tmp=$(mktemp -d -p /var/tmp); trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/base" "$tmp/pages"
git archive "$1" | tar -x -C "$tmp/base"
tar -xf "$HEAVY_OUT/pages.tar" -C "$tmp/pages"
ln -s "$PWD/node_modules" "$tmp/base/node_modules"
(cd board && pnpm install --frozen-lockfile --silent) # playwright-core
mv "$HEAVY_OUT/pages.tar" "$tmp/" # it needn't come back
r=0; run() { node board/e2e/t1041-old.mjs "$tmp/base" . "$tmp/pages" "$@"; }
run "$HEAVY_OUT" chromium "${2:-1}" > "$tmp/c.log" 2>&1 & c=$!
run "$HEAVY_OUT" webkit "${2:-1}" > "$tmp/w.log" 2>&1 & w=$!
[ -z "${3:-}" ] || run "$HEAVY_OUT/pictures" webkit "$3" || r=$?
wait $c || r=$?; wait $w || r=$?
cat "$tmp/c.log" "$tmp/w.log"; exit $r
