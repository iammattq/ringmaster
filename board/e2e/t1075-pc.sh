#!/bin/sh
# T1075: Put it on GitHub from a project's row, with Upload anyway, in the real board with its own core/board/server.mjs and T1069's
# stand-in for GitHub.
#   ringmaster heavy t1075-capture --kind capture --on pc --out <dir> sh board/e2e/t1075-pc.sh [<the commit before it>]
# With a commit, the row as that has it is taken too, before.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
echo "after: $(git rev-parse HEAD)"
build .
if [ -n "${1:-}" ]; then
  echo "before: $(git rev-parse "$1")"
  mkdir "$tmp/was"
  git archive "$1" | tar -x -C "$tmp/was"
  build "$tmp/was"
  (cd board && node e2e/t1075.mjs before "$tmp/was")
fi
cd board
node e2e/t1075.mjs after
