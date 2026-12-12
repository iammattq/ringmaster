#!/bin/sh
# T576's before and after as one capture job on the PC, into <out>: t576-capture.mjs on the branch's sample preview
# (after) and main's (before, at the commit given); and shape-capture.mjs's Park with Decided picked, a study's Drop and
# the category menu (the ideas-chat and ideas fixtures) on each, renamed <frame>-<width>-<theme>-<before|after>.png.
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t576-capture.sh <out> <main commit>
set -u
out=${1:?usage: sh board/e2e/t576-capture.sh <out> <main commit>}
before=${2:?the main commit to compare with}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out"
frames="homes-a-decided homes-b-study-drop dialog-category"
shape() { # <board dir> <side>: the shape frames, light, renamed
  tmp=$(mktemp -d)
  (cd "$1" && pnpm build >/dev/null 2>&1 && node e2e/shape-capture.mjs "$tmp" $frames) | grep -v '^saved' | tail -5
  for f in "$tmp"/*-light-board.png; do [ -e "$f" ] && cp "$f" "$out/$(basename "$f" -board.png)-$2.png"; done
  rm -rf "$tmp"
}
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null 2>&1 || { echo "the branch's build failed"; exit 1; }
node e2e/t576-capture.mjs dist-sample "$out" after; a=$?
shape "$root/board" after
main=$(mktemp -d)
git -C "$root" archive "$before" | tar -x -C "$main" || exit 1
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null 2>&1) || { echo "main's build failed"; rm -rf "$main"; exit 1; }
node e2e/t576-capture.mjs "$main/board/dist-sample" "$out" before; c=$?
shape "$main/board" before
rm -rf "$main"
echo "after $a before $c"
