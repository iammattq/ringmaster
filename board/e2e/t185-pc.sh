#!/bin/sh
# T185's checks and captures (the startup page, Cut), in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t185 --kind capture --on pc --out <out> sh board/e2e/t185-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t185-check.mjs into <out>/after (the -after.png of each pair, strips, videos);
# 2. <main commit>'s page (git archive, built in a temp dir): t185-check.mjs before into <out>/before (the -before.png);
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt;
# 4. pc.sh (interact + captures) into <out>/pc and the sample checks into <out>/sample: the board as before under the page.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t185-pc.sh <out> <main commit>}
base=${2:?usage: t185-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t185-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0 pc=0 sample=0
node e2e/t185-check.mjs dist "$out/after" >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t185-check.mjs "$tmp/board/dist" "$out/before" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t185-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
sh e2e/pc.sh "${out#"$root"/}/pc" >"$out/pc.txt" 2>&1; pc=$?
pnpm run build:sample >"$out/sample-build.log" 2>&1 && node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
cat "$out/after.txt"; tail -3 "$out/before.txt"
grep -hE '^FAIL|FAIL ' "$out/pc.txt" "$out/sample.txt"
tail -6 "$out/suite.txt"
echo "t185-pc: after $after, before $before, suite $suite, types $types, pc $pc, sample $sample"
[ "$after" -eq 0 ] && [ "$before" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$sample" -eq 0 ]
