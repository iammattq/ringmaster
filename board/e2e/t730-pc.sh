#!/bin/sh
# From the project root on the PC. Both builds include the board typecheck.
set -eu
out=${1:?output folder}
base=${2:?main commit}
root=$PWD
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git archive "$base" board core | tar -x -C "$tmp"
ln -s "$root/node_modules" "$tmp/node_modules"
for phase in before after; do
  tree=$root
  if [ "$phase" = before ]; then tree=$tmp; fi
  (cd "$tree/board" && pnpm install --frozen-lockfile --silent && pnpm build)
  node board/e2e/t730-capture.mjs "$out" "$tree" "$phase"
done
