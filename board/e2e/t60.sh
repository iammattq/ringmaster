#!/bin/sh
# T60's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t60 --kind capture --on pc --out <out> sh board/e2e/t60.sh <out> <main commit>
# 1. sample-check.mjs on this branch into <out>/sample;
# 2. t60-check.mjs (every text box's computed size at 402 touch and 1440) against main (built from <main commit> by
#    git archive) into <out>/t60;
# 3. pc.sh (interact + capture) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t60.sh <out> <main commit>}
main=${2:?usage: t60.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$main" board core | tar -x -C "$work" || exit 1
ln -s "$root/board/node_modules" "$work/board/node_modules"
( cd "$work/board" && npx vite build --mode sample --base ./ --outDir dist-sample >"$root/$out/main-build.log" 2>&1 ); built=$?
if [ "$built" -eq 0 ]; then node e2e/t60-check.mjs "$root/$out/t60" dist-sample "$work/board/dist-sample"; t60=$?; else t60=1; fi

sh e2e/pc.sh "$out/pc"; pc=$?

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t60: sample $sample, main built $built, t60-check $t60, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$built" -eq 0 ] && [ "$t60" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
