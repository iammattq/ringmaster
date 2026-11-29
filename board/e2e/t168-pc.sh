#!/bin/sh
# T168's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t168 --kind capture --on pc --out <out> sh board/e2e/t168-pc.sh <out>
# 1. the harness's whole suite (suite.sh) into <out>/suite.txt, and the board typecheck into <out>/types.txt;
# 2. the sample build, then t168-check.mjs (the bell's foot names the page) into <out>/captures, lines in <out>/t168.txt.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t168-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >"$out/build.txt" 2>&1 || { echo "t168-pc: the sample build failed"; tail -20 "$out/build.txt"; exit 1; }
node e2e/t168-check.mjs "$out/captures" >"$out/t168.txt" 2>&1; check=$?
cat "$out/t168.txt"
tail -6 "$out/suite.txt"
echo "t168-pc: suite $suite, types $types, check $check"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$check" -eq 0 ]
