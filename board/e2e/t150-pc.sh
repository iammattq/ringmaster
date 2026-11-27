#!/bin/sh
# T150's checks and captures (Restart PM at red only; its burst thinner and smaller), in one job on the PC:
#   ringmaster heavy t150 --kind capture --on pc --out <out> sh board/e2e/t150-pc.sh <out> <before commit>
# <before commit>: main before T150 (26a0acf). The suite (suite.sh) into <out>/suite.txt; the board typecheck into
# <out>/types.txt; on this branch's sample build sample-check.mjs into <out>/sample (restart-check.mjs
# isn't run: it looks for Restart in the header's centre, which T139 moved it from, and fails on main too); then <before commit>'s sample build
# (git archive, this branch's fixture copied in) beside this branch's, t150-capture.mjs into <out>/captures.
# Each step runs regardless; exits non-zero if any failed. T150_ONLY (burst, vitals; comma-separated): the
# captures alone, those parts of them.
set -u
out=${1:?usage: t150-pc.sh <out> <before commit>}
base=${2:?usage: t150-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 sample=0
touch "$out/suite.txt" "$out/sample.txt"
[ -z "${T150_ONLY:-}" ] && { sh "$root/board/e2e/suite.sh" "$out"; suite=$?; }
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
[ -z "${T150_ONLY:-}" ] && { pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?; }
pnpm run build:sample >"$out/after-build.log" 2>&1 || { echo "t150-pc: this branch's sample build failed"; exit 1; }
[ -z "${T150_ONLY:-}" ] && { node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# the board imports core/types.d.ts: both folders
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
cp "$root/board/e2e/fixture/state.json" "$tmp/board/e2e/fixture/state.json"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/before-build.log" 2>&1 ); built=$?
captures=1
[ "$built" -eq 0 ] && { node e2e/t150-capture.mjs "$tmp/board/dist-sample" dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?; }

grep -hE '^FAIL|FAIL ' "$out/sample.txt" "$out/captures.txt"
tail -6 "$out/suite.txt"
echo "t150-pc: suite $suite, types $types, sample $sample, before built $built, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$captures" -eq 0 ]
