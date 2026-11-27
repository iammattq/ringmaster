#!/bin/sh
# T47's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t47 --kind capture --on pc --out <out> sh board/e2e/t47-pc.sh <out> <main commit>
# 1. the sample checks on this branch (sample-check.mjs, PM vitals included) into <out>/sample;
# 2. main's header beside this branch's (header-compare.mjs), main built from <main commit> by git archive, into
#    <out>/compare;
# 3. pc.sh (interact + capture) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t47-pc.sh <out> <main commit>}
base=${2:?usage: t47-pc.sh <out> <main commit>}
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
if [ "$built" -eq 0 ]; then LABEL=T47 node e2e/header-compare.mjs "$tmp/board/dist-sample" dist-sample "$root/$out/compare"; compare=$?; fi

# SKIP_PC_SH=1: leave pc.sh out (a laptop run while the PC is down, D262: only what the task asks for)
pc=0
if [ -z "${SKIP_PC_SH:-}" ]; then sh e2e/pc.sh "$out/pc"; pc=$?; fi

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t47-pc: sample $sample, main built $built, compare $compare, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$compare" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
