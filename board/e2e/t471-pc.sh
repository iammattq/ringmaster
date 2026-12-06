#!/bin/sh
# T471's captures (Metrics' Releases | Month control and the Month screen), in one job on the PC:
#   ringmaster heavy t471 --kind capture --on pc --out <out> sh board/e2e/t471-pc.sh <out> <before-commit> [<spec html>]
# Builds <before-commit>'s page (git archive of board and core) as "before" and this tree's as "after", then
# t471-capture.mjs into <out>/captures; lines into <out>/captures.txt. <spec html>: the spec page saved in the tree
# (untracked: it holds real data), for its Sessions chart beside Month's.
# T471_SUITE=1: the suite (suite.sh) into <out>/suite.txt and the board typecheck into <out>/types.txt as well.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t471-pc.sh <out> <before-commit>}
before=${2:?usage: t471-pc.sh <out> <before-commit>}
spec=${3:-}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/after-build.log" 2>&1 || { echo "t471-pc: this tree's build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$before" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/before-build.log" 2>&1 || { echo "t471-pc: $before's build failed (before-build.log)"; exit 1; }
captures=0 suite=0 types=0
node e2e/t471-capture.mjs "$out/captures" before="$tmp/board/dist" after=dist ${spec:+spec="$root/$spec"} >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
if [ "${T471_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t471-pc: captures $captures, suite $suite, types $types"
[ "$captures" -eq 0 ] && [ "$suite" -eq 0 ] && [ "$types" -eq 0 ]
