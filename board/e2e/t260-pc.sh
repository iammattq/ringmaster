#!/bin/sh
# T260's captures (the switch's 45° blur wipe and the launch loop's ring as the loader), with the suite, in one job on the PC:
#   ringmaster heavy t260 --kind capture --on pc --out <out> sh board/e2e/t260-pc.sh <out> <main commit> [only]
# 1. this tree's page (pnpm build) on the fixture server: t260-capture.mjs after into <out>/captures (recordings, stills,
#    the rest frame's -after.png, the checks);
# 2. <main commit>'s page and fixture server (git archive, built in a temp dir): the rest frame's -before.png;
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# With [only] (e.g. wipe,loader: the early frames for the PM), step 1 alone, that part of it.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t260-pc.sh <out> <main commit> [only]}
base=${2:?usage: t260-pc.sh <out> <main commit> [only]}
only=${3:-all}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t260-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0
node e2e/t260-capture.mjs "$out/captures" "$root" dist after "$only" >"$out/after.txt" 2>&1; after=$?
cat "$out/after.txt"
if [ "$only" != all ]; then echo "t260-pc: after $after (only $only)"; exit "$after"; fi
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t260-capture.mjs "$out/captures" "$tmp" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t260-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
cat "$out/before.txt"; tail -6 "$out/suite.txt"
echo "t260-pc: after $after, main's shots $before, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
