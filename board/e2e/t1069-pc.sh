#!/bin/sh
# T1069: save my files and put it on GitHub, in the real board with its own core/board/server.mjs and a stand-in for GitHub.
#   ringmaster heavy t1069-capture --kind capture --on pc --out <dir> sh board/e2e/t1069-pc.sh
#   … sh board/e2e/t1069-pc.sh --before <main's commit>     the screen after adding alone, as main has it
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/main"
  git archive "$2" | tar -x -C "$tmp/main"
  build "$tmp/main"
  (cd board && pnpm install --frozen-lockfile --silent && node e2e/t1069.mjs before "$tmp/main")
  exit
fi
echo "after: $(git rev-parse HEAD)"
build .
cd board
node e2e/t1069.mjs after
