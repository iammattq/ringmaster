#!/bin/sh
# T90's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t90 --kind capture --on pc --out <out> sh board/e2e/t90-pc.sh <out>
# The harness suite into <out>/suite.txt; pc.sh into <out>/pc; on the sample build t90-check.mjs into <out>/t90 and
# t34-check.mjs is skipped (it needs main's build). Exits non-zero if any failed.
set -u
out=${1:?usage: t90-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm vitest run --maxWorkers=4 >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
sh e2e/pc.sh "$out/pc" >"$out/pc.txt" 2>&1; pc=$?
pnpm run build:sample >/dev/null || exit 1
node e2e/t90-check.mjs "$out/t90" >"$out/t90.txt" 2>&1; t90=$?
echo "t90-pc: suite $suite, pc.sh $pc, t90 $t90"
grep -hE '^FAIL|FAIL ' "$out/pc.txt" "$out/t90.txt"; tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$t90" -eq 0 ]
