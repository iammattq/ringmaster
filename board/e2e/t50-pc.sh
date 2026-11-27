#!/bin/sh
# T50's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t50 --kind capture --on pc --out <out> sh board/e2e/t50-pc.sh <out>
# 1. the sample checks (sample-check.mjs, the PM vitals' line read without Restart) into <out>/sample;
# 2. Restart PM in the vitals (restart-check.mjs): 1440 and 402, dark and light, offered at red and after two
#    compactions, the two-step press, its steps, a refusal, a stopped restart, into <out>/restart;
# 3. pc.sh (interact, capture, the context warning's check with its new words) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t50-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?
node e2e/restart-check.mjs "$root/$out/restart"; restart=$?
pc=0
if [ -z "${SKIP_PC_SH:-}" ]; then sh e2e/pc.sh "$out/pc"; pc=$?; fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi
echo "t50-pc: sample $sample, restart $restart, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$restart" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
