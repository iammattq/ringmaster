#!/bin/sh
# T161's captures (the phone's top: no empty band under the status bar), in one job on the PC:
#   ringmaster heavy t161 --kind capture --on pc --out <out> sh board/e2e/t161-pc.sh <out> [<commit> ...]
# Each <commit>'s sample build (git archive of board and core) and this tree's, in t161-capture.mjs at 402 (tab and
# standalone, the safe area emulated) and 1440, into <out>/captures; lines into <out>/captures.txt.
# T161_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board typecheck into <out>/types.txt as well.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t161-pc.sh <out> [<commit> ...]}
shift
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t161-pc: this tree's sample build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
builds=""
for c in "$@"; do
  mkdir -p "$tmp/$c"
  git -C "$root" archive "$c" board core | tar -x -C "$tmp/$c"
  if ( cd "$tmp/$c/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample ) >"$out/build-$c.log" 2>&1; then
    builds="$builds $c=$tmp/$c/board/dist-sample"
  else echo "t161-pc: $c's sample build failed (build-$c.log)"; fi
done
captures=0 suite=0 types=0
# shellcheck disable=SC2086
node e2e/t161-capture.mjs "$out/captures" $builds after=dist-sample >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
if [ "${T161_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t161-pc: captures $captures, suite $suite, types $types"
[ "$captures" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
