#!/bin/sh
# T109's checks in one PC job (browsers never run on the laptop):
#   ringmaster heavy t109 --kind capture --on pc --out <out> sh board/e2e/t109.sh <out> <before commit>
# 1. the harness's whole suite into <out>/suite.log; the board's typecheck;
# 2. t109-check.mjs on this branch's sample build, with <before commit>'s sample build (git archive) for the strip's
#    before captures, into <out>/t109;
# 3. the checks this change touched: sample-check.mjs (the pills' glyphs, the + on Ideas' head) into <out>/sample,
#    then pc.sh (interact: the phone's pills by name) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t109.sh <out> <before commit>}
base=${2:?usage: t109.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
# the board's packages first: the suite renders levain's ColumnStrip from board/node_modules
( cd board && pnpm install --frozen-lockfile --silent ) || exit 1
echo "== harness suite"
# vitest's fs module cache kept board-phone-pills' transform from before the levain bump (6 false fails): clear it
pnpm exec vitest run --clearCache >/dev/null 2>&1
pnpm exec vitest run --maxWorkers=4 >"$out/suite.log" 2>&1; suite=$?
tail -n 6 "$out/suite.log"
cd "$root/board" || exit 1
echo "== board typecheck"
pnpm exec tsc --noEmit -p .; types=$?
pnpm build:sample >"$out/build.log" 2>&1 || { tail -n 30 "$out/build.log"; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
echo "== before's sample build ($base)"
git -C "$root" archive "$base" board core | tar -x -C "$work"
( cd "$work/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample ) >"$out/before-build.log" 2>&1; built=$?
beforeDist=
[ "$built" -eq 0 ] && beforeDist="$work/board/dist-sample"
echo "== t109-check"
node e2e/t109-check.mjs "$out/t109" dist-sample $beforeDist; t109=$?
echo "== sample-check"
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
grep -E '^FAIL' "$out/sample.txt"; tail -n 1 "$out/sample.txt"
echo "== pc.sh"
sh e2e/pc.sh "$out/pc" >"$out/pc.txt" 2>&1; pc=$?
grep -E '^FAIL' "$out/pc.txt"
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
[ "$preview" -eq 0 ] && cp -r dist-preview "$out/preview"
echo "t109: suite=$suite types=$types before-built=$built t109=$t109 sample=$sample pc=$pc preview=$preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t109" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
