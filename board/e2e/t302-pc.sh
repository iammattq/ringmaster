#!/bin/sh
# T302's captures (a look's window wider on a large screen), with the suite and the typecheck, in one job on the PC:
#   ringmaster heavy t302 --kind capture --on pc --out <out> sh board/e2e/t302-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t302-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t302-capture.mjs before into <out>/captures;
# 3. the --diff of each pair (every 402 px frame must be main's, pixel for pixel) into <out>/captures/diff.txt;
# 4. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t302-pc.sh <out> <main commit>}
base=${2:?usage: t302-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t302-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 diff=0 suite=0 types=0
node e2e/t302-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t302-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t302-pc: main's build failed"; fi
node e2e/t302-capture.mjs "$out/captures" --diff >"$out/diff.txt" 2>&1; diff=$?
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
echo "tsc --noEmit -p board: exit $types" >>"$out/types.txt"
cat "$out/after.txt"; tail -3 "$out/before.txt"; cat "$out/diff.txt"; tail -6 "$out/suite.txt"
echo "t302-pc: after $after, main's shots $before, diff $diff, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$diff" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
