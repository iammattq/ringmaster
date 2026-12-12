#!/bin/sh
# T574's before and after pairs as one capture job on the PC: shape-capture.mjs's t574 states (a held member's In review
# card, a stopped card, Watch's story with 12-hour times) on this tree (after) and on main's tree at the commit given
# (before), with this tree's capture script in both, so each side's holder words come from its own core/board/holder.mjs
# and its page from its own build. Saves <frame>-before.png and <frame>-after.png side by side in <out>. From your worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t574.sh <out> <main commit>
set -u
out=${1:?usage: sh board/e2e/t574.sh <out> <main commit>}
before=${2:?the main commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out"
STATES="t574-review t574-stopped t574-watch-story"
# <tree> <side>: build its page, run this tree's capture script there, name each picture <frame>-<side>.png
side() {
  tmp=$(mktemp -d)
  (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build >/dev/null) || { echo "the $2 build failed"; return 1; }
  [ "$1" = "$root" ] || cp "$root/board/e2e/shape-capture.mjs" "$1/board/e2e/shape-capture.mjs"
  (cd "$1/board" && node e2e/shape-capture.mjs "$tmp" $STATES); rc=$?
  for f in "$tmp"/state-*-board.png; do
    [ -e "$f" ] || continue
    b=$(basename "$f" -board.png); mv "$f" "$out/${b#state-}-$2.png"
  done
  rm -rf "$tmp"
  return $rc
}
side "$root" after; a=$?
main=$(mktemp -d)
git -C "$root" archive "$before" | tar -x -C "$main" || exit 1
side "$main" before; c=$?
rm -rf "$main"
ls "$out"
echo "after $a before $c"
