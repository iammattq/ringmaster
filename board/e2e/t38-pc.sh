#!/bin/sh
# T38's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t38 --kind capture --on pc --out <out> sh board/e2e/t38-pc.sh <out> <main commit>
# 1. the sample checks on this branch (sample-check.mjs, the menu's working and idle rings included) into <out>/sample;
# 2. main's open project menu beside this branch's (menu-compare.mjs), main built from <main commit> by git archive,
#    into <out>/compare;
# 3. pc.sh (interact + capture) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t38-pc.sh <out> <main commit>}
base=${2:?usage: t38-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$root/$out/main-build.log" 2>&1 ); built=$?
compare=1
if [ "$built" -eq 0 ]; then node e2e/menu-compare.mjs "$tmp/board/dist-sample" dist-sample "$root/$out/compare"; compare=$?; fi

sh e2e/pc.sh "$out/pc"; pc=$?

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t38-pc: sample $sample, main built $built, compare $compare, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$compare" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
