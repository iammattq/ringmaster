#!/bin/sh
# Run on the PC from the root, with main's commit and "bar" or "deck".
set -eu
base=$(mktemp -d)
trap 'rm -rf "$base"' EXIT
git archive "$1" board core | tar -x -C "$base"
for app in board "$base/board"; do
  (cd "$app" && pnpm install --frozen-lockfile --silent && pnpm build >"$base/build.log") || { tail -30 "$base/build.log"; exit 1; }
done
node board/e2e/t792-capture.mjs "$base/board/dist" "$2"
