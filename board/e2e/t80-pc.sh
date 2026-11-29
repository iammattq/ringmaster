#!/bin/sh
# T80's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t80 --kind capture --on pc --out <out> sh board/e2e/t80-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board typecheck into <out>/types.txt;
# 3. t80-check.mjs (Ask with images: paste, Add image, thumbnails; the card's line, the dialog, Make an idea) into
#    <out>/t80, then t69-check.mjs and questions-check.mjs (the answer's dialog and the Ask dialog, both touched) into
#    <out>/t69 and <out>/questions;
# 4. the board's sample checks (sample-check.mjs) into <out>/board-sample;
# 5. the sample preview built with relative paths into <out>/preview, for the previews folder (open it with ?questions=t80).
# Exits non-zero if any failed.
set -u
out=${1:?usage: t80-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
(cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >/dev/null || exit 1
node e2e/t80-check.mjs "$out/t80" >"$out/t80.txt" 2>&1; check=$?
grep -E '^FAIL|t80-check:' "$out/t80.txt"
node e2e/t69-check.mjs "$out/t69" >"$out/t69.txt" 2>&1; t69=$?
grep -E '^FAIL|t69-check:' "$out/t69.txt"
node e2e/questions-check.mjs dist-sample "$out/questions" >"$out/questions.txt" 2>&1; questions=$?
grep -E '^FAIL' "$out/questions.txt"
node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
grep -E '^FAIL' "$out/board-sample.txt"
tail -6 "$out/suite.txt"
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t80-pc: suite $suite, types $types, t80 $check, t69 $t69, questions $questions, board sample $board, preview $preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$check" -eq 0 ] && [ "$t69" -eq 0 ] && [ "$questions" -eq 0 ] && [ "$board" -eq 0 ] && [ "$preview" -eq 0 ]
