#!/bin/sh
# T594's before and after pairs as one capture job on the PC, on this tree's page (T594 changes the capture only): the
# done-open frames (the pairs set) with the base commit's capture script (before: the fixed + over the group) and this
# tree's (after: hidden); T594's states with this tree's script, before with SHAPE_NO_CLEAR=1 (the old centring, half a
# card under the bar) and the base's core/board/holder.mjs (the holders it computes), after without. Saves
# <frame>-before.png and <frame>-after.png side by side in <out>. From your worktree:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t594.sh <out> <base commit>
set -u
out=${1:?usage: sh board/e2e/t594.sh <out> <base commit>}
base=${2:?the commit whose capture script is the before}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out"
STATES="t559-cut-lead t559-review-question t574-review t594-you-question"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build >/dev/null || { echo "the build failed"; exit 1; }
old=e2e/.t594-before-shape-capture.mjs
git -C "$root" show "$base:board/e2e/shape-capture.mjs" > "$old" || exit 1
# <side> <frames dir>: name each picture <frame>-<side>.png
keep() {
  for f in "$2"/state-*-board.png "$2"/kanban-done-open-*-board.png; do
    [ -e "$f" ] || continue
    n=$(basename "$f" -board.png); mv "$f" "$out/${n#state-}-$1.png"
  done
  rm -rf "$2"
}
a=$(mktemp -d); b=$(mktemp -d)
node e2e/shape-capture.mjs "$a" pairs $STATES; ra=$?
node "$old" "$b" pairs; rb=$?
# the before's holders from the base's holder.mjs (item 2: a stage-you card's holder line), put back after
# (into a temp file first, so a failed show leaves holder.mjs whole; the trap puts it back on an interrupt too)
git -C "$root" show "$base:core/board/holder.mjs" > "$b.base.mjs" || exit 1
cp ../core/board/holder.mjs "$b.holder.mjs" || exit 1
trap 'mv "$b.holder.mjs" ../core/board/holder.mjs' EXIT INT TERM
mv "$b.base.mjs" ../core/board/holder.mjs
SHAPE_NO_CLEAR=1 node e2e/shape-capture.mjs "$b" $STATES || rb=$?
mv "$b.holder.mjs" ../core/board/holder.mjs; trap - EXIT INT TERM
rm -f "$old"
keep after "$a"; keep before "$b"
ls "$out"
echo "after $ra before $rb"
