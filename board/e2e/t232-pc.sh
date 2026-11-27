#!/bin/sh
# T232's captures (the phone's top: no band under the status bar; a startup page that doesn't move), in one job on the PC:
#   HEAVY_ENV=T232_SUITE ringmaster heavy t232 --kind capture --on pc --out <out> sh board/e2e/t232-pc.sh <out> <before-commit>
# The before commit's sample build (git archive of board and core) and this tree's, in t232-capture.mjs, into
# <out>/captures; lines into <out>/captures.txt. T232_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board
# typecheck into <out>/types.txt as well. Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t232-pc.sh <out> <before-commit>}
before=${2:?usage: t232-pc.sh <out> <before-commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t232-pc: this tree's sample build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$before" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample ) >"$out/before-build.log" 2>&1 || { echo "t232-pc: $before's sample build failed"; tail -20 "$out/before-build.log"; exit 1; }
captures=0 suite=0 types=0
node e2e/t232-capture.mjs "$out/captures" before="$tmp/board/dist-sample" after=dist-sample >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
if [ "${T232_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t232-pc: captures $captures, suite $suite, types $types"
[ "$captures" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
