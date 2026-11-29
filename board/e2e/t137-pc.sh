#!/bin/sh
# T137's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t137-suite --kind capture --on pc --out <out> sh board/e2e/t137-pc.sh <out> <before commit>
# <before commit>: main before T137 (02a9f92). The suite (suite.sh) into <out>/suite.txt; the board typecheck into <out>/types.txt;
# on this branch's sample build sample-check.mjs into <out>/sample; then <before commit>'s sample build (git archive,
# this branch's fixture copied in: the same board state) beside this branch's, t137-capture.mjs into <out>/captures.
# main's sample-check on its build into <out>/main-sample.txt (informational). Each step runs regardless; exits non-zero if any failed.
# T137_ONLY=1: the captures alone; T137_SHOTS (comma-separated tags, e.g. desktop1440-light-restart,phone402-dark-sample)
# narrows them to those.
set -u
out=${1:?usage: t137-pc.sh <out> <before commit>}
base=${2:?usage: t137-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 sample=0
touch "$out/suite.txt" "$out/sample.txt"
[ -z "${T137_ONLY:-}" ] && { sh "$root/board/e2e/suite.sh" "$out"; suite=$?; }
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
[ -z "${T137_ONLY:-}" ] && { pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?; }
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t137-pc: this branch's sample build failed"; exit 1; }
if [ -z "${T137_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
cp "$root/board/e2e/fixture/state.json" "$tmp/board/e2e/fixture/state.json"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/before-build.log" 2>&1 ); built=$?
captures=1
if [ "$built" -eq 0 ]; then
  node e2e/t137-capture.mjs "$tmp/board/dist-sample" dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
  # main's own sample-check on its build, to tell this branch's failures from ones main already has (informational)
  [ -z "${T137_ONLY:-}" ] && ( cd "$tmp/board" && node e2e/sample-check.mjs "$out/main-sample" >"$out/main-sample.txt" 2>&1 )
fi

grep -hE '^FAIL|FAIL ' "$out/sample.txt" "$out/captures.txt"
[ -s "$out/main-sample.txt" ] && grep -hE '^FAIL|FAIL ' "$out/main-sample.txt" | sed 's/^/main: /'
tail -6 "$out/suite.txt"
echo "t137-pc: suite $suite, types $types, sample $sample, before built $built, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$captures" -eq 0 ]
