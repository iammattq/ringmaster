#!/bin/sh
# T69's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t69 --kind capture --on pc --out <out> sh board/e2e/t69-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. t69-check.mjs (the answer's dialog on screen, tables, Archive, Dismiss, Make an idea, the archive) into <out>/t69;
# 3. questions-check.mjs (T49's questions, with Archive in Done's place) into <out>/questions;
# 4. the board's sample checks (sample-check.mjs) into <out>/board-sample;
# 5. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Exits non-zero if any failed. T69_ONLY=1 skips 1, 3 and 4.
set -u
out=${1:?usage: t69-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 board=0 questions=0
if [ -z "${T69_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/t69-check.mjs "$out/t69"; check=$?
if [ -z "${T69_ONLY:-}" ]; then
  node e2e/questions-check.mjs dist-sample "$out/questions" >"$out/questions.txt" 2>&1; questions=$?
  grep -E '^FAIL' "$out/questions.txt"
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
  grep -E '^FAIL' "$out/board-sample.txt"
  tail -6 "$out/suite.txt"
fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t69-pc: suite $suite, t69 $check, questions $questions, board sample $board, preview $preview"
[ "$suite" -eq 0 ] && [ "$check" -eq 0 ] && [ "$questions" -eq 0 ] && [ "$board" -eq 0 ] && [ "$preview" -eq 0 ]
