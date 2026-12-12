#!/bin/sh
# T525's captures (Metrics' done-to-main tile in Releases and chart in Month) and the board typecheck, in one job on the PC:
#   ringmaster heavy t525 --kind capture --on pc --out <out> sh board/e2e/t525-pc.sh <out> <before-commit> [<live json>]
# Builds <before-commit>'s page (git archive of board and core) as "before" and this tree's as "after", then
# t525-capture.mjs into <out>/captures; lines into <out>/captures.txt; the board typecheck into <out>/types.txt.
# <live json>: the real { landed, metrics, month } saved in the tree (untracked: it names real projects), else the
# samples; the samples' after frames go to <out>/captures-sample either way.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t525-pc.sh <out> <before-commit> [<live json>]}
before=${2:?usage: t525-pc.sh <out> <before-commit> [<live json>]}
live=${3:-}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/after-build.log" 2>&1 || { echo "t525-pc: this tree's build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$before" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/before-build.log" 2>&1 || { echo "t525-pc: $before's build failed (before-build.log)"; exit 1; }
node e2e/t525-capture.mjs "$out/captures" before="$tmp/board/dist" after=dist ${live:+live="$root/$live"} >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
# the samples too (a filled month and releases with a trend): after only
node e2e/t525-capture.mjs "$out/captures-sample" after=dist >"$out/captures-sample.txt" 2>&1; sample=$?
cat "$out/captures-sample.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
tail -20 "$out/types.txt"
echo "t525-pc: captures $captures, sample $sample, types $types"
[ "$captures" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$types" -eq 0 ]
