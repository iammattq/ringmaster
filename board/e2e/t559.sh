#!/bin/sh
# T559's before and after pairs as one capture job on the PC (as t574.sh): the kanban's pairs set (for its done-open
# frames) and T559's states (a cut amber lead, a member building nothing with a question) on this tree (after) and on
# the tree at the commit given (before: T574's head). The pairs set runs with each tree's own capture script, so the
# before shows the old scroll and hover; the T559 states run with this tree's script in both, so each side's holder,
# fixture and page are its own. Saves <frame>-before.png and <frame>-after.png side by side in <out>. From your worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t559.sh <out> <base commit>
set -u
out=${1:?usage: sh board/e2e/t559.sh <out> <base commit>}
before=${2:?the commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out"
STATES="t559-cut-lead t559-review-question"
# <tree> <side>: build its page, run this tree's capture script there, keep the done-open frames and the states
side() {
  tmp=$(mktemp -d)
  (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build >/dev/null) || { echo "the $2 build failed"; return 1; }
  # the pairs set (its done-open frames) with the tree's own script; the T559 states, which only this tree's script
  # has, with this tree's script in both
  (cd "$1/board" && node e2e/shape-capture.mjs "$tmp" pairs); rc=$?
  [ "$1" = "$root" ] || cp "$root/board/e2e/shape-capture.mjs" "$1/board/e2e/shape-capture.mjs"
  (cd "$1/board" && node e2e/shape-capture.mjs "$tmp" $STATES) || rc=$?
  for f in "$tmp"/state-*-board.png "$tmp"/kanban-done-open-*-board.png; do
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
