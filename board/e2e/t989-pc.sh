#!/bin/sh
# T989: removing an added computer in Settings, in the real board.
#   ringmaster heavy t989-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t989-pc.sh
#   … sh board/e2e/t989-pc.sh --before <commit>     the computer's page alone, as that commit has it
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/was"
  git archive "$2" | tar -x -C "$tmp/was"
  build "$tmp/was"
  (cd board && pnpm install --frozen-lockfile --silent && node e2e/t989.mjs "$tmp/was")
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
cd board
node e2e/t989.mjs "$@"
