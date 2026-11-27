#!/bin/sh
# T203's captures (the usage popover with Claude's limits missing, and kept from 40 minutes ago), before and after, in one job on the PC:
#   HEAVY_ENV=T203_BEFORE T203_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t203 --kind capture --on pc --out <out> sh board/e2e/t203-pc.sh <out>
# Builds this tree's page, and main's (T203_BEFORE, a commit in this tree's history, unpacked into a scratch folder),
# then runs this tree's t203-capture.mjs on each with the same fixtures into <out>/captures (before.txt, after.txt).
# T203_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board typecheck into <out>/types.txt as well.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t203-pc.sh <out>}
before=${T203_BEFORE:?T203_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t203-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t203-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t203-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node e2e/t203-capture.mjs "$out/captures" "$main/board/dist" before >"$out/before.txt" 2>&1; b=$?
node e2e/t203-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; a=$?
cat "$out/before.txt" "$out/after.txt"
suite=0 types=0
if [ "${T203_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t203-pc: before $b, after $a, suite $suite, types $types"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
