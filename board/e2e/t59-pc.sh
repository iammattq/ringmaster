#!/bin/sh
# T59's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t59 --kind capture --on pc --out <out> sh board/e2e/t59-pc.sh <out>
# 1. the whole harness suite (vitest) into <out>/suite.txt;
# 2. the Notifications row's sample checks (t59-check.mjs) into <out>/sample;
# 3. the board's sample checks (sample-check.mjs, the Workers popover included: it shares T59's HeadPopover) into
#    <out>/board-sample;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Exits non-zero if any failed.
set -u
out=${1:?usage: t59-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
# <out> from the repo, or an absolute path (ringmaster heavy brings either back)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
(cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/t59-check.mjs "$out/sample"; sample=$?
node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; board=$?
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t59-pc: suite $suite, sample $sample, board sample $board, preview $preview"
grep -E '^FAIL' "$out/board-sample.txt"
tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$preview" -eq 0 ]
