#!/bin/sh
# T184's captures (the usage ring beside the bell and its popover), before and after, in one job on the PC:
#   HEAVY_ENV=T184_BEFORE T184_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t184 --kind capture --on pc --out <out> sh board/e2e/t184-pc.sh <out>
# Builds this tree's page, and main's (T184_BEFORE, a commit in this tree's history, unpacked into a scratch folder),
# then runs this tree's t184-capture.mjs on each with the same fixtures into <out>/captures (before.txt, after.txt).
# T184_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board typecheck into <out>/types.txt as well.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t184-pc.sh <out>}
before=${T184_BEFORE:?T184_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t184-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t184-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t184-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node e2e/t184-capture.mjs "$out/captures" "$main/board/dist" before >"$out/before.txt" 2>&1; b=$?
node e2e/t184-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; a=$?
cat "$out/before.txt" "$out/after.txt"
suite=0 types=0
if [ "${T184_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t184-pc: before $b, after $a, suite $suite, types $types"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
