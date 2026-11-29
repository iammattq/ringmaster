#!/bin/sh
# T95's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t95 --kind capture --on pc --out <out> sh board/e2e/t95-pc.sh <out>
# The harness suite into <out>/suite.txt; the board typecheck; on the sample build t95-check.mjs into <out>/t95 and
# sample-check.mjs (the switcher's rows read the burst now) into <out>/sample. Exits non-zero if any failed.
set -u
out=${1:?usage: t95-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm vitest run --maxWorkers=4 >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >/dev/null || exit 1
node e2e/t95-check.mjs "$out/t95" >"$out/t95.txt" 2>&1; t95=$?
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
echo "t95-pc: suite $suite, types $types, t95 $t95, sample $sample"
grep -hE '^FAIL|FAIL ' "$out/t95.txt" "$out/sample.txt"; tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t95" -eq 0 ] && [ "$sample" -eq 0 ]
