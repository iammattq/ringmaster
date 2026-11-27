#!/bin/sh
# T170's captures (Deploy on the newest release), in one job on the PC:
#   ringmaster heavy t170 --kind capture --on pc --out <out> sh board/e2e/t170-pc.sh <out>
# Builds this tree's page, then t170-capture.mjs into <out>/captures; lines into <out>/captures.txt.
# T170_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board typecheck into <out>/types.txt as well.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t170-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t170-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
captures=0 suite=0 types=0
node e2e/t170-capture.mjs "$out/captures" dist >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
if [ "${T170_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t170-pc: captures $captures, suite $suite, types $types"
[ "$captures" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
