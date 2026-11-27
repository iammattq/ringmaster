#!/bin/sh
# T197's captures (the release warning at 22 unreleased, 1440 light), before and after, and the t61 check, in one PC job:
#   HEAVY_ENV=T197_BEFORE T197_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t197 --kind capture --on pc --out <out> sh board/e2e/t197-pc.sh <out>
# Builds this tree's sample page and main's (T197_BEFORE, unpacked into a scratch folder), runs this tree's
# t197-capture.mjs on each into <out>/captures (before.txt, after.txt), then t61-check.mjs on this tree's (t61.txt).
set -u
out=${1:?usage: t197-pc.sh <out>}
before=${T197_BEFORE:?T197_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t197-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t197-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample) >"$out/build-main.log" 2>&1 || { echo "t197-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node e2e/t197-capture.mjs "$out/captures" "$main/board/dist-sample" before >"$out/before.txt" 2>&1; b=$?
node e2e/t197-capture.mjs "$out/captures" dist-sample after >"$out/after.txt" 2>&1; a=$?
node e2e/t61-check.mjs "$out/t61" >"$out/t61.txt" 2>&1; t61=$?
cat "$out/before.txt" "$out/after.txt"; grep -E '^FAIL' "$out/t61.txt"; tail -1 "$out/t61.txt"
echo "t197-pc: before $b, after $a, t61 $t61"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ] && [ "$t61" -eq 0 ]
