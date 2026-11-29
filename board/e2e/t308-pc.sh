#!/bin/sh
# T308's measures and captures (the ring and the word mark on one line), in one job on the PC:
#   ringmaster heavy t308 --kind capture --on pc --out <out> sh board/e2e/t308-pc.sh <out> <main commit> [<y> ...]
# 1. this tree's page (pnpm build): t308-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t308-capture.mjs before, then one run per <y>
#    (a reading: main's word mark centred on y <y> of its 184 box), into <out>/captures;
# 3. unless T308_SHOTS_ONLY is set: the suite (suite.sh) into <out>/suite.txt, the board typecheck into <out>/types.txt.
# Each step runs regardless; exits non-zero if a counted step failed (main's runs are measures only).
set -u
out=${1:?usage: t308-pc.sh <out> <main commit> [<y> ...]}
base=${2:?usage: t308-pc.sh <out> <main commit> [<y> ...]}
shift 2
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t308-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 suite=0 types=0
node e2e/t308-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t308-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1
  for y in "$@"; do node e2e/t308-capture.mjs "$out/captures" "$tmp/board/dist" "y$y" "$y" >"$out/y$y.txt" 2>&1; done
else echo "t308-pc: main's build failed"; fi
if [ -z "${T308_SHOTS_ONLY:-}" ]; then
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  cd "$root/board" || exit 1
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  echo "tsc --noEmit -p board: exit $types" >>"$out/types.txt"
  tail -6 "$out/suite.txt"
fi
cat "$out/after.txt"; cat "$out/before.txt"
for y in "$@"; do grep -v '^PASS\|^FAIL' "$out/y$y.txt" | grep 'brand offsets\|done\|error'; done
echo "t308-pc: after $after, suite $suite, types $types"
[ "$after" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
