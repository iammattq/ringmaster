#!/bin/sh
# T118's checks in one PC job (browsers never run on the laptop):
#   ringmaster heavy t118 --kind capture --on pc --out <out> sh board/e2e/t118.sh <out> <main commit>
# 1. the harness's whole suite into <out>/suite.log; the board's typecheck;
# 2. t118-check.mjs on this branch's sample build, with main's sample build (git archive of <main commit>) for the
#    side-by-side captures, into <out>/t118;
# 3. the checks this change touched: sample-check.mjs (the phone's drag section rewritten) into <out>/sample and
#    t57-check.mjs (its phone drag dropped) into <out>/t57, then pc.sh (interact: the desktop's drags) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t118.sh <out> <main commit>}
base=${2:?usage: t118.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== harness suite"
pnpm exec vitest run --maxWorkers=4 >"$out/suite.log" 2>&1; suite=$?
tail -n 6 "$out/suite.log"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== board typecheck"
pnpm exec tsc --noEmit -p .; types=$?
pnpm build:sample >/dev/null || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
echo "== main's sample build ($base)"
git -C "$root" archive "$base" board core | tar -x -C "$work"
( cd "$work/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample ) >"$out/main-build.log" 2>&1; built=$?
mainDist=
[ "$built" -eq 0 ] && mainDist="$work/board/dist-sample"
echo "== t118-check"
node e2e/t118-check.mjs "$out/t118" dist-sample $mainDist; t118=$?
echo "== sample-check"
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
grep -E '^FAIL' "$out/sample.txt"; tail -n 1 "$out/sample.txt"
echo "== t57-check"
node e2e/t57-check.mjs "$out/t57" dist-sample >"$out/t57.txt" 2>&1; t57=$?
grep -E '^FAIL' "$out/t57.txt"
echo "== pc.sh"
sh e2e/pc.sh "$out/pc" >"$out/pc.txt" 2>&1; pc=$?
grep -E '^FAIL' "$out/pc.txt"
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
[ "$preview" -eq 0 ] && cp -r dist-preview "$out/preview"
echo "t118: suite=$suite types=$types main-built=$built t118=$t118 sample=$sample t57=$t57 pc=$pc preview=$preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t118" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$t57" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
