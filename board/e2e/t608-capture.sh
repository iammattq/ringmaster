#!/bin/sh
# T608's before and after (t608-capture.mjs) as one capture job on the PC: the branch's sample preview (after)
# and the base's (before, at the commit given: main, or the branch T608 is stacked on), into <out>. Main's build takes the branch's fixture/metrics.json, so both
# read the same snapshots. From your worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t608-capture.sh <out> <main commit>
set -u
out=${1:?usage: sh board/e2e/t608-capture.sh <out> <main commit>}
before=${2:?the main commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null 2>&1 || { echo "the branch's build failed"; exit 1; }
node e2e/t608-capture.mjs dist-sample "$out" after; a=$?
main=$(mktemp -d)
git -C "$root" archive "$before" | tar -x -C "$main" || exit 1
cp "$root/board/e2e/fixture/metrics.json" "$main/board/e2e/fixture/metrics.json"
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null 2>&1) || { echo "main's build failed"; rm -rf "$main"; exit 1; }
node e2e/t608-capture.mjs "$main/board/dist-sample" "$out" before; c=$?
rm -rf "$main"
echo "after $a before $c"
