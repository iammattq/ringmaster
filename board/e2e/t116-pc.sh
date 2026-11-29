#!/bin/sh
# T116's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t116 --kind capture --on pc --out <out> sh board/e2e/t116-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the board typecheck into <out>/types.txt;
# 3. t116-check.mjs (a held card's Waiting for line: its chips, their states and links; an old hold unchanged) into
#    <out>/t116, with its captures;
# 4. the board's sample checks (sample-check.mjs) into <out>/board-sample;
# 5. the sample preview built with relative paths into <out>/preview (open it with ?waits).
# Exits non-zero if any failed. T116_ONLY=1 runs only the build and t116-check.
set -u
out=${1:?usage: t116-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 board=0
if [ -z "${T116_ONLY:-}" ]; then
  (cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >"$out/build.txt" 2>&1 || { tail -20 "$out/build.txt"; exit 1; }
node e2e/t116-check.mjs "$out/t116" >"$out/t116.txt" 2>&1; check=$?
grep -E '^FAIL|t116-check:' "$out/t116.txt"
if [ -z "${T116_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
  grep -E '^FAIL' "$out/board-sample.txt"
  tail -6 "$out/suite.txt"
fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t116-pc: suite $suite, types $types, t116 $check, board sample $board, preview $preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$check" -eq 0 ] && [ "$board" -eq 0 ] && [ "$preview" -eq 0 ]
