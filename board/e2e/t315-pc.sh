#!/bin/sh
# T315's captures and checks (Needs work on a paired look sends from step 1), with the suite and the typecheck, in one
# job on the PC:
#   ringmaster heavy t315 --kind capture --on pc --out <out> sh board/e2e/t315-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t315-capture.mjs after into <out>/captures, pair-check.mjs into <out>/pair;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t315-capture.mjs before into <out>/captures;
# 3. main's own pair-check.mjs on main's page into <out>/pair-main (shots and checks only: which of pair-check's FAILs
#    are main's too);
# 4. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t315-pc.sh <out> <main commit>}
base=${2:?usage: t315-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t315-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 pair=0 suite=0 types=0
node e2e/t315-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
node e2e/pair-check.mjs "$out/pair" >"$out/pair.txt" 2>&1; pair=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t315-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
  ( cd "$tmp/board" && node e2e/pair-check.mjs "$out/pair-main" >"$out/pair-main.txt" 2>&1 )
else before=1; echo "t315-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
echo "tsc --noEmit -p board: exit $types" >>"$out/types.txt"
cat "$out/after.txt"; tail -3 "$out/before.txt"; grep -E '^FAIL' "$out/pair.txt" "$out/pair-main.txt"; tail -6 "$out/suite.txt"
echo "t315-pc: after $after, main's shots $before, pair $pair, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
