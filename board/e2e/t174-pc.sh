#!/bin/sh
# T174's captures (a way back from preview links in the Home Screen app), in one job on the PC:
#   ringmaster heavy t174 --kind capture --on pc --out <out> sh board/e2e/t174-pc.sh <out>
# Builds this tree's page, then t174-capture.mjs into <out>/captures; lines into <out>/captures.txt.
# T174_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board typecheck into <out>/types.txt as well.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t174-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t174-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
captures=0 suite=0 types=0
node e2e/t174-capture.mjs "$out/captures" dist >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
if [ "${T174_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t174-pc: captures $captures, suite $suite, types $types"
[ "$captures" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
