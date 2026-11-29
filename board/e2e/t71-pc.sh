#!/bin/sh
# T71's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t71 --kind capture --on pc --out <out> sh board/e2e/t71-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. t71-check.mjs (since T75: the popovers' wrappers hold no layer at rest; the switcher, Workers and More on top) into <out>/t71;
# 3. the board's sample checks (sample-check.mjs: the switcher and the Workers popover) into <out>/board-sample;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Exits non-zero if any failed. T71_ONLY=1 skips 1 and 3.
set -u
out=${1:?usage: t71-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 board=0
if [ -z "${T71_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/t71-check.mjs "$out/t71"; check=$?
if [ -z "${T71_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
  grep -E '^FAIL' "$out/board-sample.txt"
  tail -6 "$out/suite.txt"
fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t71-pc: suite $suite, t71 $check, board sample $board, preview $preview"
[ "$suite" -eq 0 ] && [ "$check" -eq 0 ] && [ "$board" -eq 0 ] && [ "$preview" -eq 0 ]
