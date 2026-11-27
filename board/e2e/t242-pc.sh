#!/bin/sh
# T242's captures (a look's one After thumbnail and its slider: Before | After, Reference | After; a noBefore look), with the suite, in one job on the PC:
#   ringmaster heavy t242 --kind capture --on pc --out <out> sh board/e2e/t242-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t242-capture.mjs after into <out>/captures (the -after.png of each pair, the desktop check);
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t242-capture.mjs before into <out>/captures (the -before.png);
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t242-pc.sh <out> <main commit>}
base=${2:?usage: t242-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t242-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0
node e2e/t242-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t242-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t242-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
cat "$out/after.txt"; tail -3 "$out/before.txt"; tail -6 "$out/suite.txt"
echo "t242-pc: after $after, main's shots $before, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
