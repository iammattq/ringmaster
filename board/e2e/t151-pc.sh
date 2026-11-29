#!/bin/sh
# T151's checks and captures (the phone menu on levain v0.9.0's canvas Drawer), in one job on the PC:
#   ringmaster heavy t151 --kind capture --on pc --out <out> sh board/e2e/t151-pc.sh <out> <before commit>
# <before commit>: main before T151 (32c8440, levain v0.8.0). The suite (suite.sh) into <out>/suite.txt; the board
# typecheck into <out>/types.txt; sample-check.mjs on this tree's sample build into <out>/sample; t151-capture.mjs (the
# open drawer at 402, dark and light) into <out>/captures.
# T151_ONLY=compare: the levain bump's check alone: <before commit>'s sample build (git archive) beside this tree's, in
# t88-compare.mjs (the whole board at 1440 and 402, dark and light, six scenes; pixels and text) into <out>/compare,
# t151-compare.mjs (the To do and release dialogs at both sizes; the phone's Releases tab and toggle through the menu,
# which t88's … can't reach since T149) into <out>/compare151, and t151-capture.mjs on each build into <out>/drawer-before and <out>/drawer-after (the before fails T151's checks:
# its captures are what count). Exits on the compare.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t151-pc.sh <out> <before commit>}
base=${2:?usage: t151-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t151-pc: this tree's sample build failed"; exit 1; }

if [ "${T151_ONLY:-}" = compare ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  # the board imports core/types.d.ts: both folders
  git -C "$root" archive "$base" board core | tar -x -C "$tmp"
  ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample ) >"$out/before-build.log" 2>&1; built=$?
  compare=1 compare151=1
  touch "$out/compare.txt" "$out/compare151.txt"
  if [ "$built" -eq 0 ]; then
    node e2e/t88-compare.mjs "$tmp/board/dist-sample" dist-sample "$out/compare" >"$out/compare.txt" 2>&1; compare=$?
    node e2e/t151-compare.mjs "$tmp/board/dist-sample" dist-sample "$out/compare151" >"$out/compare151.txt" 2>&1; compare151=$?
    node e2e/t151-capture.mjs "$tmp/board/dist-sample" "$out/drawer-before" >"$out/drawer-before.txt" 2>&1
    node e2e/t151-capture.mjs dist-sample "$out/drawer-after" >"$out/drawer-after.txt" 2>&1
  fi
  cat "$out/compare.txt"
  echo "-- t151 scenes"; cat "$out/compare151.txt"
  echo "-- drawer before"; cat "$out/drawer-before.txt"
  echo "-- drawer after"; cat "$out/drawer-after.txt"
  echo "t151-pc: before built $built, compare $compare, t151 scenes $compare151"
  [ "$compare" -eq 0 ] && [ "$compare151" -eq 0 ]
  exit
fi

suite=0 types=0 sample=0 captures=0
touch "$out/suite.txt" "$out/sample.txt" "$out/captures.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
node e2e/t151-capture.mjs dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
grep -hE '^FAIL|FAIL ' "$out/sample.txt"
cat "$out/captures.txt"
tail -6 "$out/suite.txt"
echo "t151-pc: suite $suite, types $types, sample $sample, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$captures" -eq 0 ]
