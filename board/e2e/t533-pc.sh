#!/bin/sh
# T533's captures (the split, the slowest tenth and waiting now beside done to main) and the board typecheck, in one job
# on the PC:
#   ringmaster heavy t533 --kind capture --on pc --out <out> sh board/e2e/t533-pc.sh <out> <before-commit> [<live json> ...]
# Builds <before-commit>'s page (git archive of board and core) as "before" and this tree's as "after", then
# t533-capture.mjs for the samples into <out>/sample, and for each <live json> (the real { landed, metrics, month } saved
# in the tree, untracked: it names real projects) into <out>/<its name>; each one's lines into <out>/<name>.txt; the
# board typecheck into <out>/types.txt. Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t533-pc.sh <out> <before-commit> [<live json> ...]}
before=${2:?usage: t533-pc.sh <out> <before-commit> [<live json> ...]}
shift 2
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/after-build.log" 2>&1 || { echo "t533-pc: this tree's build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$before" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/before-build.log" 2>&1 || { echo "t533-pc: $before's build failed (before-build.log)"; exit 1; }
fails=0
node e2e/t533-capture.mjs "$out/sample" before="$tmp/board/dist" after=dist >"$out/sample.txt" 2>&1 || fails=$((fails + 1))
cat "$out/sample.txt"
for live in "$@"; do
  name=$(basename "$live" .json)
  node e2e/t533-capture.mjs "$out/$name" before="$tmp/board/dist" after=dist live="$root/$live" >"$out/$name.txt" 2>&1 || fails=$((fails + 1))
  cat "$out/$name.txt"
done
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
tail -20 "$out/types.txt"
echo "t533-pc: capture runs failed $fails, types $types"
[ "$fails" -eq 0 ] && [ "$types" -eq 0 ]
