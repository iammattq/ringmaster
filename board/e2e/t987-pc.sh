#!/bin/sh
# T987: a computer asks to join and is approved, in the real board, on a phone and a desktop.
#   ringmaster heavy t987-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t987-pc.sh
#   … sh board/e2e/t987-pc.sh --before <main's commit>     Settings and Add a computer, as main has them
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/main"
  git archive "$2" | tar -x -C "$tmp/main"
  build "$tmp/main"
  (cd board && pnpm install --frozen-lockfile --silent && node e2e/t987.mjs "$tmp/main")
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
cd board
node e2e/t987.mjs
