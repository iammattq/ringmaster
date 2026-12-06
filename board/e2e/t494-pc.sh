#!/bin/sh
# T494's captures (B5 at Review, Checks running, passed and failed: its strip and tooltip), in one job on the PC:
#   ringmaster heavy t494 --kind capture --on pc --out <out> sh board/e2e/t494-pc.sh <out> <before-commit>
# Builds <before-commit>'s page (git archive of board and core) as "before" and this tree's as "after", then
# t494-capture.mjs into <out>/captures; lines into <out>/captures.txt.
# T494_SUITE=1: the suite (suite.sh) into <out>/suite.txt as well. The board typecheck into <out>/types.txt always.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t494-pc.sh <out> <before-commit>}
before=${2:?usage: t494-pc.sh <out> <before-commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/after-build.log" 2>&1 || { echo "t494-pc: this tree's build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$before" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/before-build.log" 2>&1 || { echo "t494-pc: $before's build failed (before-build.log)"; exit 1; }
captures=0 suite=0 types=0
node e2e/t494-capture.mjs "$out/captures" before="$tmp/board/dist" after=dist >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
tail -20 "$out/types.txt"
if [ "${T494_SUITE:-}" = 1 ]; then
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t494-pc: captures $captures, suite $suite, types $types"
[ "$captures" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
