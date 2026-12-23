#!/bin/sh
# T902: the frames of a stopped or blocked card, before (main's build and its own rules) and after.
#   ringmaster heavy t902-e2e --kind capture --on pc --out <dir> sh board/e2e/t902-pc.sh <main's commit> [before]
# `before`: only the before frames. No commit (`t902`): only this branch's checks and frames.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?main commit, or t902}" != t902 ]; then
  mkdir "$tmp/base"
  git archive "$1" | tar -x -C "$tmp/base"
  build "$tmp/base" base
  # the script's own packages, for a before-only run
  [ -d board/node_modules ] || (cd board && pnpm install --frozen-lockfile --silent)
  (cd board && FIXTURE_BASE="$tmp/base" node e2e/t902.mjs --before)
  [ "${2:-}" != before ] || exit 0
fi
build . build
cd board
node e2e/t902.mjs
