#!/bin/sh
# T153's checks and captures (the phone menu's Work board row), in one job on the PC:
#   ringmaster heavy t153 --kind capture --on pc --out <out> sh board/e2e/t153-pc.sh <out>
# The suite (suite.sh) into <out>/suite.txt; the board typecheck into <out>/types.txt; sample-check.mjs on this tree's
# sample build into <out>/sample; t153-capture.mjs (the open drawer at 402, dark and light, and the work board after
# Work board from Releases) into <out>/captures. (t151-capture.mjs counts four menu rows, so it no longer applies.)
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t153-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t153-pc: the sample build failed"; tail -20 "$out/build.log"; exit 1; }

suite=0 types=0 sample=0 captures=0
touch "$out/suite.txt" "$out/sample.txt" "$out/captures.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
node e2e/t153-capture.mjs dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
grep -hE '^FAIL|FAIL ' "$out/sample.txt"
cat "$out/captures.txt"
tail -6 "$out/suite.txt"
echo "t153-pc: suite $suite, types $types, sample $sample, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$captures" -eq 0 ]
