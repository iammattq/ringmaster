#!/bin/sh
# T983: /keys with a phone as the only key: the pictures, and what that key is asked for and what it isn't, on stand-ins (t983.mjs).
#   ringmaster heavy t983-keys --kind capture --on pc --out <dir> sh board/e2e/t983-pc.sh [<main's commit>, for the befores too]
#   … sh board/e2e/t983-pc.sh steps     the steps alone
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
before=${1:-} only=
[ "$before" != steps ] || { only=steps; before=; }
if [ -n "$before" ]; then
  echo "before: $(git rev-parse "$before")"
  mkdir "$tmp/main"
  git archive "$before" | tar -x -C "$tmp/main"
  build "$tmp/main"
fi
echo "after: $(git rev-parse HEAD)"
build .
[ -z "$before" ] || node board/e2e/t983.mjs "$tmp/main"
node board/e2e/t983.mjs $only
