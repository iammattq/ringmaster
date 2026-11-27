#!/bin/sh
# MP1's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy mp1 --kind capture --on pc --out <out> sh board/e2e/mp1-pc.sh <out>
# 1. the sample checks on this branch (sample-check.mjs, the worker count's popover included) into <out>/sample, with
#    the switcher's captures and motion traces beside the popover's for comparison;
# 2. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Exits non-zero if either failed.
set -u
out=${1:?usage: mp1-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi
echo "mp1-pc: sample $sample, preview $preview"
[ "$sample" -eq 0 ] && [ "$preview" -eq 0 ]
