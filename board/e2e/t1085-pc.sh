#!/bin/sh
# T1085: a merge question pressed once, before the change and after, and a clip of it (t1085.mjs).
#   ringmaster heavy t1085-merge --kind capture --on pc --out <dir> sh board/e2e/t1085-pc.sh [<main's commit>, for the befores too]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ -n "${1:-}" ]; then
  mkdir "$tmp/main"
  git archive "$1" | tar -x -C "$tmp/main"
  build "$tmp/main"
fi
build .
[ -z "${1:-}" ] || node board/e2e/t1085.mjs "$tmp/main"
node board/e2e/t1085.mjs
