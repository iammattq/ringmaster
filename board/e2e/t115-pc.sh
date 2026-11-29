#!/bin/sh
# T115's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t115 --kind capture --on pc --out <out> sh board/e2e/t115-pc.sh <out> [<before commit>]
# <before commit>: the board before levain's Column (default: main at this branch's base, git merge-base main HEAD).
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board typecheck into <out>/types.txt;
# 3. the board's sample checks (sample-check.mjs) into <out>/board-sample;
# 4. t115-check.mjs: <before commit>'s sample build (git archive) beside this branch's, into <out>/compare.
# T115_ONLY=1: the builds and the compare alone. T115_SAME=1 (with T115_ONLY): <before commit> against itself, to tell
# noise from a change. Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t115-pc.sh <out> [<before commit>]}
root=$(cd "$(dirname "$0")/../.." && pwd)
base=${2:-$(git -C "$root" merge-base main HEAD)}
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
# the board's dependencies first: the suite imports the board's components (and levain) from board/node_modules
(cd "$root/board" && pnpm install --frozen-lockfile --silent) || exit 1
suite=0 types=0 board=0
touch "$out/suite.txt" "$out/types.txt" "$out/board-sample.txt"
if [ -z "${T115_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
if [ -z "${T115_ONLY:-}" ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
fi
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t115-pc: this branch's sample build failed"; tail -20 "$out/after-build.log"; exit 1; }
if [ -z "${T115_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/before-build.log" 2>&1 ); built=$?
compare=1
if [ "$built" -eq 0 ]; then
  after=dist-sample; [ -n "${T115_SAME:-}" ] && after="$tmp/board/dist-sample"
  node e2e/t115-check.mjs "$tmp/board/dist-sample" "$after" "$out/compare" >"$out/compare.txt" 2>&1; compare=$?
fi

grep -hE '^FAIL|^ROUND|t115-check:' "$out/board-sample.txt" "$out/compare.txt"
tail -5 "$out/suite.txt"
echo "t115-pc: base $base, suite $suite, types $types, board sample $board, before built $built, compare $compare"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$board" -eq 0 ] && [ "$compare" -eq 0 ]
