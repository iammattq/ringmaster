#!/bin/sh
# T152's checks and captures, in one job on the PC:
#   ringmaster heavy t152 --kind capture --on pc --out <out> sh board/e2e/t152-pc.sh <out>
# The suite (suite.sh) into <out>/suite.txt; the board built; t152-capture.mjs (the PM-logged-out alarm at 402 and 1440,
# dark and light) into <out>/captures. Each step runs regardless; exits non-zero if any failed. T152_ONLY=captures: the
# captures alone.
set -u
out=${1:?usage: t152-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0
touch "$out/suite.txt"
# the board's packages first: the suite's board tests render with them
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
[ -z "${T152_ONLY:-}" ] && { sh "$root/board/e2e/suite.sh" "$out"; suite=$?; }
pnpm build >"$out/build.log" 2>&1 || { echo "t152-pc: the board build failed"; exit 1; }
node e2e/t152-capture.mjs "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
tail -6 "$out/suite.txt"
echo "t152-pc: suite $suite, captures $captures"
[ "$suite" -eq 0 ] && [ "$captures" -eq 0 ]
