#!/bin/sh
# T127's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t127-suite --kind capture --on pc --out <out> sh board/e2e/t127-pc.sh <out> <before commit>
# <before commit>: main before T127. The suite (suite.sh) into <out>/suite.txt; the board typecheck into <out>/types.txt;
# on this branch's sample build sample-check.mjs into <out>/sample and progress-check.mjs into <out>/progress; then
# <before commit>'s sample build (git archive, this branch's fixture copied in: the same board state) beside this
# branch's, t127-capture.mjs into <out>/captures. Each step runs regardless; exits non-zero if any failed.
# T127_ONLY=1: the captures alone; T127_SHOTS (comma-separated tags, e.g. desktop1440-light,phone402-dark-in-progress)
# narrows them to those.
set -u
out=${1:?usage: t127-pc.sh <out> <before commit>}
base=${2:?usage: t127-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 sample=0 progress=0
touch "$out/suite.txt" "$out/sample.txt" "$out/progress.txt"
[ -z "${T127_ONLY:-}" ] && { sh "$root/board/e2e/suite.sh" "$out"; suite=$?; }
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
[ -z "${T127_ONLY:-}" ] && { pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?; }
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t127-pc: this branch's sample build failed"; exit 1; }
if [ -z "${T127_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
  node e2e/progress-check.mjs "$out/progress" >"$out/progress.txt" 2>&1; progress=$?
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
cp "$root/board/e2e/fixture/state.json" "$tmp/board/e2e/fixture/state.json"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/before-build.log" 2>&1 ); built=$?
captures=1
if [ "$built" -eq 0 ]; then
  node e2e/t127-capture.mjs "$tmp/board/dist-sample" dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
fi

grep -hE '^FAIL|FAIL ' "$out/sample.txt" "$out/progress.txt" "$out/captures.txt"
tail -6 "$out/suite.txt"
echo "t127-pc: suite $suite, types $types, sample $sample, progress $progress, before built $built, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$progress" -eq 0 ] && [ "$captures" -eq 0 ]
