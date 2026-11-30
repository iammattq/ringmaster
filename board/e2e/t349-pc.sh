#!/bin/sh
# T349's captures (two usage rings in one button beside the bell), before and after, in one job on the PC:
#   HEAVY_ENV=T349_BEFORE T349_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t349 --kind capture --on pc --out <out> sh board/e2e/t349-pc.sh <out>
# Builds this tree's page and main's (T349_BEFORE, unpacked into a scratch folder), then runs this tree's
# t349-capture.mjs on each with the same fixtures into <out>/captures (before.txt, after.txt); the after run checks the
# bell's and theme button's sizes against the before run's. Exits non-zero if either run failed.
set -u
out=${1:?usage: t349-pc.sh <out>}
before=${T349_BEFORE:?T349_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t349-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t349-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t349-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node e2e/t349-capture.mjs "$out/captures" "$main/board/dist" before >"$out/before.txt" 2>&1; b=$?
BEFORE_SIZES="$out/captures/sizes-before.json" node e2e/t349-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; a=$?
cat "$out/before.txt" "$out/after.txt"
echo "t349-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
