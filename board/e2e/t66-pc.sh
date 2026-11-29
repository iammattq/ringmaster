#!/bin/sh
# T66's checks, in one job on the PC (browsers never run on the laptop):
#   T34_MAIN=<main commit> HEAVY_ENV=T34_MAIN ringmaster heavy t66 --kind capture --on pc --out <out> sh board/e2e/t66-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt, and the board's typecheck;
# 2. the board's sample checks twice (sample.sh: sample-check and progress-check; the second run for the Stack step's
#    flake) into <out>/run1, <out>/run2, the preview into <out>/run1/preview;
# 3. t34-check (the count, its size and centring, before and after crops, the 1024 header) into <out>/t34.
# Exits non-zero if any failed. <out> is relative to the repo root.
set -u
out=${1:?usage: t66-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"
(cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$root/$out/suite.txt" 2>&1; suite=$?
(cd "$root/board" && pnpm install --frozen-lockfile --silent && npx tsc --noEmit -p .) >"$root/$out/typecheck.txt" 2>&1; tsc=$?
sh "$root/board/e2e/sample.sh" "$out/run1" >"$root/$out/run1.txt" 2>&1; run1=$?
sh "$root/board/e2e/sample.sh" "$out/run2" >"$root/$out/run2.txt" 2>&1; run2=$?
sh "$root/board/e2e/t34.sh" "$out" >"$root/$out/t34.txt" 2>&1; t34=$?
echo "t66-pc: suite $suite, typecheck $tsc, sample run1 $run1, run2 $run2, t34 $t34"
grep -hE '^(FAIL|DIAG)' "$root/$out/run1.txt" "$root/$out/run2.txt" "$root/$out/t34.txt"
tail -5 "$root/$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$tsc" -eq 0 ] && [ "$run1" -eq 0 ] && [ "$run2" -eq 0 ] && [ "$t34" -eq 0 ]
