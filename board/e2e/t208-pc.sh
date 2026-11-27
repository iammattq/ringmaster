#!/bin/sh
# T208's captures and checks (the launch screen holds one loop, then wipes to the board), with the suite, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t208 --kind capture --on pc --out <out> sh board/e2e/t208-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t208-capture.mjs into <out>/after (the -after.png of each pair, the wipe strips, recordings);
# 2. <main commit>'s page (git archive, built in a temp dir): t208-capture.mjs before into <out>/before (the -before.png);
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t208-pc.sh <out> <main commit>}
base=${2:?usage: t208-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
# the WebKit strip (iPhone emulation): playwright-core's own WebKit build
pnpm exec playwright-core install webkit >"$out/webkit-install.log" 2>&1 || echo "t208-pc: webkit install failed (webkit-install.log)"
pnpm build >"$out/build.log" 2>&1 || { echo "t208-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0
node e2e/t208-capture.mjs dist "$out/after" >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t208-capture.mjs "$tmp/board/dist" "$out/before" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t208-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
cat "$out/after.txt"; tail -3 "$out/before.txt"
tail -6 "$out/suite.txt"
echo "t208-pc: after $after, before $before, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$before" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
