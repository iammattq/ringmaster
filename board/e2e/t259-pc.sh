#!/bin/sh
# T259's captures (round 4: New task, New idea and New question in one cream button, levain's FabMenu v0.14.0, open
# in the same fill; the whole flow through each form), with the suite and the e2e scripts, in one job on the PC:
#   ringmaster heavy t259 --kind capture --on pc --out <out> sh board/e2e/t259-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t259-capture.mjs after into <out>/captures (the -after.png of each pair, the list and
#    form frames, the flow recordings and sheets, and the checks);
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t259-capture.mjs before into <out>/captures (the
#    -before.png: the board closed, and each New button's dialog typed as the after's form);
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt (its exit code last);
# 4. t259-e2e.sh (every e2e script the add menu touched) into <out>/e2e and its summary.txt; not counted (some fail on
#    main too: see the report). E2E=0 skips it.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t259-pc.sh <out> <main commit>}
base=${2:?usage: t259-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t259-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0
node e2e/t259-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t259-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t259-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
echo "tsc --noEmit -p board: exit $types" >>"$out/types.txt"
e2e=skipped
if [ "${E2E:-1}" != 0 ]; then sh "$root/board/e2e/t259-e2e.sh" "$out/e2e" >"$out/e2e.txt" 2>&1; e2e=$?; cat "$out/e2e/summary.txt"; fi
cat "$out/after.txt"; tail -3 "$out/before.txt"; tail -6 "$out/suite.txt"
echo "t259-pc: after $after, main's shots $before, suite $suite, types $types, e2e $e2e (not counted)"
[ "$after" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
