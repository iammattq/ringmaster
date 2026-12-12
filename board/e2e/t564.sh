#!/bin/sh
# T564's before and after pairs as one capture job on the PC (as t559.sh): T564's states (the 170 px stress frame, In
# review's amber lines, the PM strip; each at 1440, 1024 and 402, light) on this tree (after) and on the tree at the
# commit given (before: T559's head), with this tree's capture script in both, so each side's page is its own. Saves
# <frame>-before.png and <frame>-after.png side by side in <out>. From your worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t564.sh <out> <base commit>
set -u
out=${1:?usage: sh board/e2e/t564.sh <out> <base commit>}
before=${2:?the commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out"
NAMES="t564-stress t564-you t564-strip"
# <tree> <side>: build its page, run this tree's capture script there, keep the states' frames
side() {
  tmp=$(mktemp -d)
  (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build >/dev/null) || { echo "the $2 build failed"; return 1; }
  [ "$1" = "$root" ] || cp "$root/board/e2e/shape-capture.mjs" "$1/board/e2e/shape-capture.mjs"
  (cd "$1/board" && node e2e/shape-capture.mjs "$tmp" $NAMES); rc=$?
  for f in "$tmp"/state-*-board.png; do
    [ -e "$f" ] || continue
    b=$(basename "$f" -board.png); mv "$f" "$out/${b#state-}-$2.png"
  done
  rm -rf "$tmp"
  return $rc
}
side "$root" after; a=$?
base=$(mktemp -d)
git -C "$root" archive "$before" | tar -x -C "$base" || exit 1
side "$base" before; c=$?
rm -rf "$base"
ls "$out"
echo "after $a before $c"
