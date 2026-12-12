#!/bin/sh
# T532's before and after of the board's landing line (t532-capture.mjs) as one capture job on the PC. The board itself
# is unchanged by T532, so one build serves both; the line's words come from main's core/landing-line.mjs (before, at
# the commit given) and this tree's (after). From the worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t532-capture.sh <out> <main commit>
set -u
out=${1:?usage: sh board/e2e/t532-capture.sh <out> <main commit>}
base=${2:?the main commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out/captures"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build >"$out/build.log" 2>&1 || { echo "the build failed"; tail -20 "$out/build.log"; exit 1; }
git -C "$root" show "$base:core/landing-line.mjs" >"$tmp/landing-line.mjs" || exit 1
node e2e/t532-capture.mjs "$out/captures" dist "$tmp/landing-line.mjs" before; c=$?
node e2e/t532-capture.mjs "$out/captures" dist "$root/core/landing-line.mjs" after; a=$?
echo "after $a before $c"
[ "$a" -eq 0 ]
