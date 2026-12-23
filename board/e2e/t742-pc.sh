#!/bin/sh
# T742: the reply box's arrow while a paste uploads, main beside this branch (t742-capture.mjs), in one PC job; the two
# builds go side by side, and so do the two runs.
#   ringmaster heavy t742 --kind capture --on pc --out <dir> sh board/e2e/t742-pc.sh <main's commit>
set -eu
out=${HEAVY_OUT:?run it through ringmaster heavy with --out}
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
git -C "$root" archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build "$root" build
wait $base
cd "$root/board"
node e2e/t742-capture.mjs "$out" before "$tmp/base/board/dist" "$tmp/base" >"$tmp/before.txt" 2>&1 & base=$!
a=0; node e2e/t742-capture.mjs "$out" after "$root/board/dist" "$root" >"$tmp/after.txt" 2>&1 || a=$?
b=0; wait $base || b=$?
cat "$tmp/before.txt" "$tmp/after.txt" | tee "$out/checks.txt"
echo "t742-pc: before $b, after $a"
[ "$a" -eq 0 ] && [ "$b" -eq 0 ]
