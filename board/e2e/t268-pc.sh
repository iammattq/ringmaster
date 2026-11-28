#!/bin/sh
# T268's captures (Ideas folds into a rail on a computer; the phone opens on Queued), with the suite, the typecheck and
# the e2e scripts, in one job on the PC:
#   ringmaster heavy t268 --kind capture --on pc --out <out> sh board/e2e/t268-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t268-capture.mjs after into <out>/captures (the -after.png of each pair, the opening's
#    frames, the motion video, the checks);
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t268-capture.mjs before into <out>/captures;
# 3. the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt;
# 4. t259-e2e.sh (the e2e scripts; the desktop ones open the rail, rail.mjs) into <out>/e2e, with main's run of the same
#    under <out>/e2e/main as the baseline. E2E=0 skips it.
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t268-pc.sh <out> <main commit>}
base=${2:?usage: t268-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t268-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 suite=0 types=0
node e2e/t268-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t268-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t268-pc: main's build failed"; fi
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
cd "$root/board" || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
echo "tsc --noEmit -p board: exit $types" >>"$out/types.txt"
e2e=skipped
if [ "${E2E:-1}" != 0 ]; then sh "$root/board/e2e/t259-e2e.sh" "$out/e2e" "$base" >"$out/e2e.txt" 2>&1; e2e=$?; echo "main:"; cat "$out/e2e/main/summary.txt" 2>/dev/null; echo "this tree:"; cat "$out/e2e/summary.txt"; fi
cat "$out/after.txt"; tail -3 "$out/before.txt"; tail -6 "$out/suite.txt"
echo "t268-pc: after $after, main's shots $before, suite $suite, types $types, e2e $e2e"
[ "$after" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
