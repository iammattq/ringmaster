#!/bin/sh
# T157's captures (the phone strip: swiped anywhere, resting in the middle), in one job on the PC:
#   ringmaster heavy t157 --kind capture --on pc --out <out> sh board/e2e/t157-pc.sh <out> <before|after> [suite]
# This tree's sample build, then t157-capture.mjs into <out>/captures (named <before|after>-<engine>-<mode>-<step>.png,
# lines in results.txt). With `suite`, also the board typecheck (<out>/types.txt) and the suite (suite.sh, <out>/suite.txt).
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t157-pc.sh <out> <before|after> [suite]}
tag=${2:-after}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t157-pc: the sample build failed"; tail -20 "$out/build.log"; exit 1; }

suite=0 types=0 captures=0
node e2e/t157-capture.mjs dist-sample "$out/captures" "$tag" >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
if [ "${3:-}" = suite ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t157-pc: captures $captures, types $types, suite $suite"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && { [ "$tag" = before ] || [ "$captures" -eq 0 ]; }
