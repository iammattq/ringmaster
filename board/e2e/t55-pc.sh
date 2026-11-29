#!/bin/sh
# T55's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t55 --kind capture --on pc --out <out> sh board/e2e/t55-pc.sh <out> <before commit>
# <before commit>: the board with the stand-ins on the T63 scale (T50's head until it is on main, then main).
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board's sample checks (sample-check.mjs) into <out>/board-sample, and context-check.mjs (on the full build)
#    into <out>/context;
# 3. t55-compare.mjs: <before commit>'s sample preview (git archive) beside this branch's, into <out>/compare; and
#    <before commit>'s own sample checks into <out>/before-sample, the baseline for any sample-check FAIL;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t55-pc.sh <out> <before commit>}
base=${2:?usage: t55-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
# the board's dependencies first: the suite imports the board's components (and levain) from board/node_modules
(cd "$root/board" && pnpm install --frozen-lockfile --silent) || exit 1
# T55_ONLY=1: the compare alone (no suite, no sample or context checks, no baseline)
suite=0 board=0 context=0
touch "$out/suite.txt" "$out/board-sample.txt" "$out/context.txt" "$out/before-sample.txt"
if [ -z "${T55_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
pnpm run build:sample >/dev/null || exit 1
if [ -z "${T55_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
  context=1
  if pnpm build >"$out/build.log" 2>&1; then node e2e/context-check.mjs "$out/context" >"$out/context.txt" 2>&1; context=$?; fi
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/before-build.log" 2>&1 ); built=$?
compare=1
if [ "$built" -eq 0 ]; then
  node e2e/t55-compare.mjs "$tmp/board/dist-sample" dist-sample "$out/compare" >"$out/compare.txt" 2>&1; compare=$?
  if [ -z "${T55_ONLY:-}" ]; then ( cd "$tmp/board" && node e2e/sample-check.mjs "$out/before-sample" >"$out/before-sample.txt" 2>&1 ); echo "before's sample checks: exit $?"; fi
fi

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi

grep -E '^(FAIL|NOTE|DIAG|INFO)' "$out/board-sample.txt" "$out/context.txt" "$out/compare.txt" "$out/before-sample.txt"
tail -5 "$out/suite.txt"
echo "t55-pc: suite $suite, board sample $board, context $context, before built $built, compare $compare, preview $preview"
[ "$suite" -eq 0 ] && [ "$board" -eq 0 ] && [ "$context" -eq 0 ] && [ "$compare" -eq 0 ] && [ "$preview" -eq 0 ]
