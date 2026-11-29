#!/bin/sh
# T78's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t78 --kind capture --on pc --out <out> sh board/e2e/t78-pc.sh <out>
# 1. the whole suite (pnpm test at the repo root) into <out>/suite.log;
# 2. pc.sh (interact, captures, empty-check, pair-check) into <out>/pc;
# 3. pair-check in dark and light (MODE) into <out>/t78-<mode>: the paired decide's own-words box, Send with words only
#    and with an option, desktop and 402 px;
# 4. sample.sh (sample-check and the preview) into <out>/sample and <out>/preview.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t78-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"

cd "$root" && pnpm install --frozen-lockfile --silent && pnpm test >"$root/$out/suite.log" 2>&1; suite=$?
tail -6 "$root/$out/suite.log"

cd "$root/board" || exit 1
sh e2e/pc.sh "$out/pc"; pc=$?
modes=0
for m in dark light; do MODE=$m node e2e/pair-check.mjs "$root/$out/t78-$m" || modes=1; done
sh e2e/sample.sh "$out"; sample=$?

echo "t78-pc: suite $suite, pc.sh $pc, pair-check modes $modes, sample $sample"
[ "$suite" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$modes" -eq 0 ] && [ "$sample" -eq 0 ]
