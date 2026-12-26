#!/bin/sh
# T991: Settings with its Computers, a computer's page and the steps to add one, in the real board.
#   ringmaster heavy t991-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t991-pc.sh [frames]
#   … sh board/e2e/t991-pc.sh --before <main's commit>     Settings alone, as main has it
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/main"
  git archive "$2" | tar -x -C "$tmp/main"
  build "$tmp/main"
  (cd board && pnpm install --frozen-lockfile --silent && node e2e/t991.mjs '' "$tmp/main")
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
cd board
node e2e/t991.mjs "${1:-}"
