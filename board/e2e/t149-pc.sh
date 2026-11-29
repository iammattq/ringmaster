#!/bin/sh
# T149's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t149 --kind capture --on pc --out <out> sh board/e2e/t149-pc.sh <out> <before commit>
# <before commit>: main before T149 (levain da2faa6). The suite (suite.sh) into <out>/suite.txt; the board typecheck
# into <out>/types.txt; sample-check.mjs on this tree's sample build into <out>/sample; t149-capture.mjs (the phone
# header, the open drawer, the drawer after Releases; 402, dark and light) into <out>/captures.
# T149_ONLY=compare: the levain bump's check alone: <before commit>'s sample build (git archive) beside this tree's, in
# t88-compare.mjs (the whole board at 1440 and 402, dark and light, six scenes; pixels and text) into <out>/compare.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t149-pc.sh <out> <before commit>}
base=${2:?usage: t149-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t149-pc: this tree's sample build failed"; exit 1; }

if [ "${T149_ONLY:-}" = compare ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  # the board imports core/types.d.ts: both folders
  git -C "$root" archive "$base" board core | tar -x -C "$tmp"
  ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample ) >"$out/before-build.log" 2>&1; built=$?
  compare=1
  [ "$built" -eq 0 ] && { node e2e/t88-compare.mjs "$tmp/board/dist-sample" dist-sample "$out/compare" >"$out/compare.txt" 2>&1; compare=$?; }
  cat "$out/compare.txt"
  echo "t149-pc: before built $built, compare $compare"
  [ "$compare" -eq 0 ]
  exit
fi

suite=0 types=0 sample=0 captures=0
touch "$out/suite.txt" "$out/sample.txt" "$out/captures.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
node e2e/t149-capture.mjs dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
grep -hE '^FAIL|FAIL ' "$out/sample.txt" "$out/captures.txt"
cat "$out/captures.txt"
tail -6 "$out/suite.txt"
echo "t149-pc: suite $suite, types $types, sample $sample, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$captures" -eq 0 ]
