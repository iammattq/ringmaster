#!/bin/sh
# T957: each phone is approved once: the pictures, and the round trip through a stand-in for tailscale serve.
#   ringmaster heavy t957-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t957-pc.sh [frames]
#   … sh board/e2e/t957-pc.sh --before <main's commit>     the befores alone, of the two screens main has too
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/main"
  git archive "$2" | tar -x -C "$tmp/main"
  build "$tmp/main"
  (cd board && pnpm install --frozen-lockfile --silent && node e2e/t957.mjs '' "$tmp/main")
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
cd board
node e2e/t957.mjs "${1:-}"
