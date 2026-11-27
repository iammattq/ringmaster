#!/bin/sh
# Just the menu comparison of t38-pc.sh: sh board/e2e/t38-compare.sh <out> <main commit>
set -u
out=${1:?usage}; base=${2:?usage}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$root/$out/main-build.log" 2>&1 ) || exit 1
node e2e/menu-compare.mjs "$tmp/board/dist-sample" dist-sample "$root/$out/compare"
