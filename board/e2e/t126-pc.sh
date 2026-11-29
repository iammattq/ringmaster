#!/bin/sh
# T126's after run: t113-pc.sh's job (the suite, the board typecheck, t113-check and sample-check on the sample build)
# through the shared suite step, so its wall time compares with t113-pc.sh's on main. The shape a new t##-pc.sh copies:
#   ringmaster heavy t126-after --kind capture --on pc --out <out> sh board/e2e/t126-pc.sh <out>
# The suite (suite.sh, TEST_WORKERS workers) into <out>/suite.txt; the board typecheck; on the sample build t113-check.mjs
# into <out>/t113 and sample-check.mjs (SAMPLE_PAGES scenes at once) into <out>/sample. Exits non-zero if any failed.
set -u
out=${1:?usage: t126-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
t0=$(date +%s)
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
t1=$(date +%s)
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >/dev/null || exit 1
node e2e/t113-check.mjs "$out/t113" >"$out/t113.txt" 2>&1; t113=$?
t2=$(date +%s)
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
t3=$(date +%s)
echo "t126-pc: suite $suite, types $types, t113 $t113, sample $sample"
echo "t126-pc: suite $((t1 - t0)) s (TEST_WORKERS=${TEST_WORKERS:-unset}), types+build+t113 $((t2 - t1)) s, sample-check $((t3 - t2)) s"
grep -hE '^FAIL|FAIL ' "$out/t113.txt" "$out/sample.txt"; tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t113" -eq 0 ] && [ "$sample" -eq 0 ]
