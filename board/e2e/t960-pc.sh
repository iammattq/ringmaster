#!/bin/sh
# T960: a new project's first screen beside main's, and the first-feature guide's steps (t960.mjs).
#   ringmaster heavy t960-capture --kind capture --on pc --out <dir> sh board/e2e/t960-pc.sh <main's commit | after> [frames]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
commit=${1:?base commit, or after}
echo "after: $(git rev-parse HEAD)"
if [ "$commit" != after ]; then
  echo "before: $(git rev-parse "$commit")"
  mkdir "$tmp/base"
  git archive "$commit" | tar -x -C "$tmp/base"
  build "$tmp/base" base & base=$!
fi
build . build
cd board
[ "$commit" = after ] || { wait $base; node e2e/t960.mjs "$tmp/base/board/dist" before "${2:-}" || echo "before: not clean"; }
node e2e/t960.mjs dist after "${2:-}"
