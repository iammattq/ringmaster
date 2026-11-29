#!/bin/sh
# T88's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t88 --kind capture --on pc --out <out> sh board/e2e/t88-pc.sh <out> <before commit>
# <before commit>: the board before levain v0.4.0's parts (main before T88).
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board's checks: pc.sh into <out>/pc, sample-check.mjs into <out>/board-sample;
# 3. t88-compare.mjs: <before commit>'s sample build (git archive) beside this branch's, into <out>/compare.
# T88_ONLY=1: the compare alone. T88_SAME=1 (with T88_ONLY): <before commit> against itself, to tell noise (a scene
# that differs between two shots of one build) from a change. Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t88-pc.sh <out> <before commit>}
base=${2:?usage: t88-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
# the board's dependencies first: the suite imports the board's components (and levain) from board/node_modules
(cd "$root/board" && pnpm install --frozen-lockfile --silent) || exit 1
suite=0 pc=0 board=0
touch "$out/suite.txt" "$out/pc.txt" "$out/board-sample.txt"
if [ -z "${T88_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
  (cd "$root/board" && sh e2e/pc.sh "$out/pc") >"$out/pc.txt" 2>&1; pc=$?
fi
cd "$root/board" || exit 1
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t88-pc: this branch's sample build failed"; exit 1; }
if [ -z "${T88_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/before-build.log" 2>&1 ); built=$?
compare=1
if [ "$built" -eq 0 ]; then
  after=dist-sample; [ -n "${T88_SAME:-}" ] && after="$tmp/board/dist-sample"
  node e2e/t88-compare.mjs "$tmp/board/dist-sample" "$after" "$out/compare" >"$out/compare.txt" 2>&1; compare=$?
fi

grep -hE '^FAIL|FAIL ' "$out/pc.txt" "$out/board-sample.txt" "$out/compare.txt"
tail -5 "$out/suite.txt"
echo "t88-pc: suite $suite, pc.sh $pc, board sample $board, before built $built, compare $compare"
[ "$suite" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$board" -eq 0 ] && [ "$compare" -eq 0 ]
