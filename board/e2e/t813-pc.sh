#!/bin/sh
# T813: the For you bar slides off with nothing waiting. Run on the PC from the root, with main's commit: builds main's board and this tree's,
# then board/e2e/t813.mjs checks and shoots both. Frames land in $HEAVY_OUT.
set -eu
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive "$1" board core | tar -x -C "$base"
for app in board "$base/board"; do
  (cd "$app" && pnpm install --frozen-lockfile --silent && pnpm build >"$base/build.log") || { tail -30 "$base/build.log"; exit 1; }
done
node board/e2e/t813.mjs "$base/board/dist" "${2:-}"
