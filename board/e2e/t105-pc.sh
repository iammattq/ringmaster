#!/bin/sh
# T105's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t105 --kind capture --on pc --out <out> sh board/e2e/t105-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board typecheck into <out>/types.txt;
# 3. t105-check.mjs (Respond on an answer, the thread, Make an idea's Writing… and the PM's idea in Ideas, linked back)
#    into <out>/t105; then the checks of what it touched: t80-check (the idea and Ask dialogs), t69-check (answers),
#    t99-check (Assess, a question), t116-check (the Waiting for chips, beside the question faces) and questions-check (Ask);
# 4. the board's sample checks (sample-check.mjs) into <out>/board-sample;
# 5. the sample preview built with relative paths into <out>/preview (open it with ?questions).
# Exits non-zero if any failed. T105_ONLY=1 runs only the build, t105-check and t80-check.
set -u
out=${1:?usage: t105-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 t80=0 t99=0 t116=0 t69=0 questions=0 board=0
if [ -z "${T105_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >"$out/build.txt" 2>&1 || { tail -20 "$out/build.txt"; exit 1; }
node e2e/t105-check.mjs "$out/t105" >"$out/t105.txt" 2>&1; check=$?
grep -E '^FAIL|t105-check:' "$out/t105.txt"
node e2e/t80-check.mjs "$out/t80" >"$out/t80.txt" 2>&1; t80=$?
grep -E '^FAIL|t80-check:' "$out/t80.txt"
if [ -z "${T105_ONLY:-}" ]; then
  node e2e/t99-check.mjs "$out/t99" >"$out/t99.txt" 2>&1; t99=$?
  grep -E '^FAIL|t99-check:' "$out/t99.txt"
  node e2e/t116-check.mjs "$out/t116" >"$out/t116.txt" 2>&1; t116=$?
  grep -E '^FAIL|t116-check:' "$out/t116.txt"
  node e2e/t69-check.mjs "$out/t69" >"$out/t69.txt" 2>&1; t69=$?
  grep -E '^FAIL|t69-check:' "$out/t69.txt"
  node e2e/questions-check.mjs dist-sample "$out/questions" >"$out/questions.txt" 2>&1; questions=$?
  grep -E '^FAIL' "$out/questions.txt"
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
  grep -E '^FAIL' "$out/board-sample.txt"
  tail -6 "$out/suite.txt"
fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t105-pc: suite $suite, types $types, t105 $check, t80 $t80, t99 $t99, t116 $t116, t69 $t69, questions $questions, board sample $board, preview $preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$check" -eq 0 ] && [ "$t80" -eq 0 ] && [ "$t99" -eq 0 ] && [ "$t116" -eq 0 ] && [ "$t69" -eq 0 ] && [ "$questions" -eq 0 ] && [ "$board" -eq 0 ] && [ "$preview" -eq 0 ]
