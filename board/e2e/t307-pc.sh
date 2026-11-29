#!/bin/sh
# T307's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t307 --kind capture --on pc --out <out> sh board/e2e/t307-pc.sh <out> <main commit>
# 1. T307_SUITE=1: the harness's whole suite (vitest) into <out>/suite.txt and the board typecheck into <out>/types.txt;
# 2. this branch's sample build: t307-check.mjs after (the checks, and the dialog's frames) into <out>/captures;
# 3. main's sample build (git archive of <main commit>): the same script, before (the frames only).
# Each step runs regardless; exits non-zero if any counted step failed.
set -u
out=${1:?usage: t307-pc.sh <out> <main commit>}
main=${2:?usage: t307-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
suite=0 types=0
if [ "${T307_SUITE:-}" = 1 ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
  tail -6 "$out/suite.txt"
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
if [ "${T307_SUITE:-}" = 1 ]; then pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?; cat "$out/types.txt"; fi
pnpm run build:sample >"$out/build.txt" 2>&1 || { tail -20 "$out/build.txt"; exit 1; }
node e2e/t307-check.mjs "$out/captures" dist-sample after; after=$?
git -C "$root" archive "$main" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample ) >"$out/main-build.txt" 2>&1; built=$?
before=1
if [ "$built" -eq 0 ]; then node e2e/t307-check.mjs "$out/captures" "$tmp/board/dist-sample" before; before=$?; else tail -20 "$out/main-build.txt"; fi
echo "t307-pc: suite $suite, types $types, after $after, main built $built, before $before"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$after" -eq 0 ] && [ "$before" -eq 0 ]
