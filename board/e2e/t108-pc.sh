#!/bin/sh
# T108's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t108 --kind capture --on pc --out <out> sh board/e2e/t108-pc.sh <out>
# 1. the harness's whole suite (vitest) into <out>/suite.txt;
# 2. on the sample build: t108-check.mjs (the laptop's switch, the rules) into <out>/t108, t59-check.mjs (the bell) into
#    <out>/t59, t75-check.mjs (the notice cards) into <out>/t75;
# 3. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t108-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm vitest run --maxWorkers=4 >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.txt" 2>&1 || { echo "t108-pc: the sample build failed"; tail -20 "$out/build.txt"; exit 1; }
node e2e/t108-check.mjs "$out/t108" >"$out/t108.txt" 2>&1; t108=$?
node e2e/t59-check.mjs "$out/t59" >"$out/t59.txt" 2>&1; t59=$?
node e2e/t75-check.mjs "$out/t75" >"$out/t75.txt" 2>&1; t75=$?
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"; if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
echo "t108-pc: suite $suite, t108 $t108, t59 $t59, t75 $t75, preview $preview"
grep -hE '^FAIL|FAIL ' "$out/t108.txt" "$out/t59.txt" "$out/t75.txt"
tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$t108" -eq 0 ] && [ "$t59" -eq 0 ] && [ "$t75" -eq 0 ] && [ "$preview" -eq 0 ]
