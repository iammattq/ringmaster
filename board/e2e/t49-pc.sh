#!/bin/sh
# T49's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t49 --kind capture --on pc --out <out> sh board/e2e/t49-pc.sh <out> <main commit>
# 1. the sample checks on this branch (sample-check.mjs, progress-check.mjs) into <out>/sample and <out>/progress;
# 2. questions-check.mjs (T49) into <out>/questions, with main (built from <main commit> by git archive) for the left
#    column beside this branch's;
# 3. pc.sh (interact + capture) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t49-pc.sh <out> <main commit>}
base=${2:?usage: t49-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?
node e2e/progress-check.mjs "$root/$out/progress"; progress=$?

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$root/$out/main-build.log" 2>&1 ); built=$?
if [ "$built" -eq 0 ]; then node e2e/questions-check.mjs dist-sample "$root/$out/questions" "$tmp/board/dist-sample"; else node e2e/questions-check.mjs dist-sample "$root/$out/questions"; fi
questions=$?

sh e2e/pc.sh "$out/pc"; pc=$?

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t49-pc: sample $sample, progress $progress, main built $built, questions $questions, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$progress" -eq 0 ] && [ "$built" -eq 0 ] && [ "$questions" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
