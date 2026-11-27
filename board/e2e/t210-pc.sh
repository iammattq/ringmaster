#!/bin/sh
# T210's captures and checks (the launch loop out of a soft tunnel by the word mark and into another), with the suite,
# in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t210 --kind capture --on pc --out <out> sh board/e2e/t210-pc.sh <out> <before commit>
# 1. this tree's page (pnpm build): t210-capture.mjs into <out>/after (the -after.png of the pair, checks, strips,
#    recordings, and that T208's wipe starts at the shorter loop's end);
# 2. <before commit>'s page (T208's branch; git archive, built in a temp dir): this tree's t210-capture.mjs before into
#    <out>/before (the -before.png);
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# Each step runs regardless; exits non-zero if a counted step failed (the before run is shots only).
set -u
out=${1:?usage: t210-pc.sh <out> <before commit>}
base=${2:?usage: t210-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t210-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0
node e2e/t210-capture.mjs dist "$out/after" >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/before-build.log" 2>&1 ); then
  node e2e/t210-capture.mjs "$tmp/board/dist" "$out/before" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t210-pc: the before build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
cat "$out/after.txt"; tail -3 "$out/before.txt"
tail -6 "$out/suite.txt"
echo "t210-pc: after $after, before $before, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$before" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
