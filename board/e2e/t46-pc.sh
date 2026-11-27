#!/bin/sh
# T46's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t46 --kind capture --on pc --out <out> sh board/e2e/t46-pc.sh <out> <main commit>
# 1. the whole suite (pnpm test at the repo root) into <out>/suite.log;
# 2. pc.sh (interact, captures, empty-check, pair-check) into <out>/pc;
# 3. pair-check on this branch in dark and light (MODE) into <out>/t46-<mode>: each step, desktop and 402 px;
# 4. main's pair-check (its one pair dialog), main built from <main commit> by git archive, the same two modes, into
#    <out>/main-<mode>, for the side by side;
# 5. sample.sh (sample-check and the preview) into <out>/sample and <out>/preview.
# Each step runs regardless; exits non-zero if any of this branch's failed.
set -u
out=${1:?usage: t46-pc.sh <out> <main commit>}
base=${2:?usage: t46-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"
cd "$root" && pnpm install --frozen-lockfile --silent && pnpm test >"$root/$out/suite.log" 2>&1; suite=$?
tail -6 "$root/$out/suite.log"

cd "$root/board" || exit 1
sh e2e/pc.sh "$out/pc"; pc=$?
modes=0
for m in dark light; do MODE=$m node e2e/pair-check.mjs "$root/$out/t46-$m" || modes=1; done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders; main's pair-check made to take MODE and 402 px, for captures only
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
sed -i -e "s|await p.goto(base, |await p.goto(base + (process.env.MODE ? '?mode=' + process.env.MODE : ''), |" -e "s|\[390, 'phone', true\]|[402, 'phone', true]|" "$tmp/board/e2e/pair-check.mjs"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$root/$out/main-build.log" 2>&1 \
  && for m in dark light; do MODE=$m node e2e/pair-check.mjs "$root/$out/main-$m" >/dev/null; done )

sh e2e/sample.sh "$out"; sample=$?

echo "t46-pc: suite $suite, pc.sh $pc, pair-check modes $modes, sample $sample"
[ "$suite" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$modes" -eq 0 ] && [ "$sample" -eq 0 ]
