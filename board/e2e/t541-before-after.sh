#!/bin/sh
# T541's before and after (t541-before-after.mjs) as one capture job on the PC: the branch's sample preview (after)
# and main's before the switch (before, at the commit given), into <out>. From your worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t541-before-after.sh <out> <main commit>
set -u
out=${1:?usage: sh board/e2e/t541-before-after.sh <out> <main commit>}
before=${2:?the main commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null 2>&1 || { echo "the branch's build failed"; exit 1; }
node e2e/t541-before-after.mjs dist-sample "$out" after; a=$?
main=$(mktemp -d)
git -C "$root" archive "$before" | tar -x -C "$main" || exit 1
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null 2>&1) || { echo "main's build failed"; rm -rf "$main"; exit 1; }
node e2e/t541-before-after.mjs "$main/board/dist-sample" "$out" before; c=$?
rm -rf "$main"
echo "after $a before $c"
