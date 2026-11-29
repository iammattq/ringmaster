#!/bin/sh
# T87's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t87 --kind capture --on pc --out <out> sh board/e2e/t87-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board typecheck into <out>/types.txt;
# 3. t87-check.mjs (every dialog fits the screen, the release dialog, Release's confirm and states, Upcoming's Release)
#    into <out>/t87; then the checks of the dialogs the fit rule touched: t69-check (answers), t61-check (the release
#    warning), questions-check (Ask), and pc.sh (interact, captures, pair-check: decide, look, run and pair dialogs)
#    into <out>/pc;
# 4. the board's sample checks (sample-check.mjs) into <out>/board-sample;
# 5. the sample preview built with relative paths into <out>/preview (open it with ?unreleased=15).
# Exits non-zero if any failed. T87_ONLY=1 runs only the build and t87-check.
set -u
out=${1:?usage: t87-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 t69=0 t61=0 questions=0 pc=0 board=0
if [ -z "${T87_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >"$out/build.txt" 2>&1 || { tail -20 "$out/build.txt"; exit 1; }
node e2e/t87-check.mjs "$out/t87" >"$out/t87.txt" 2>&1; check=$?
grep -E '^FAIL|^ERROR|t87-check:' "$out/t87.txt"
if [ -z "${T87_ONLY:-}" ]; then
  node e2e/t69-check.mjs "$out/t69" >"$out/t69.txt" 2>&1; t69=$?
  grep -E '^FAIL|t69-check:' "$out/t69.txt"
  node e2e/t61-check.mjs "$out/t61" >"$out/t61.txt" 2>&1; t61=$?
  grep -E '^FAIL' "$out/t61.txt"
  node e2e/questions-check.mjs dist-sample "$out/questions" >"$out/questions.txt" 2>&1; questions=$?
  grep -E '^FAIL' "$out/questions.txt"
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
  grep -E '^FAIL' "$out/board-sample.txt"
  rel=${out#"$root"/}
  sh e2e/pc.sh "$rel/pc" >"$out/pc.txt" 2>&1; pc=$?
  grep -E '^FAIL' "$out/pc.txt"
  tail -6 "$out/suite.txt"
fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t87-pc: suite $suite, types $types, t87 $check, t69 $t69, t61 $t61, questions $questions, board sample $board, pc $pc, preview $preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$check" -eq 0 ] && [ "$t69" -eq 0 ] && [ "$t61" -eq 0 ] && [ "$questions" -eq 0 ] && [ "$board" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
