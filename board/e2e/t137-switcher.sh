#!/bin/sh
# T137 sent back: the phone switcher's close check alone, <runs> times on this branch's sample build and on <main commit>'s
# (git archive, this branch's fixture copied in: the same board state), alternating run by run (t137-switcher.mjs).
#   ringmaster heavy t137-switcher --kind capture --on pc --out <out> sh board/e2e/t137-switcher.sh <out> <main commit> [runs]
set -u
out=${1:?usage: t137-switcher.sh <out> <main commit> [runs]}
base=${2:?usage: t137-switcher.sh <out> <main commit> [runs]}
runs=${3:-10}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/branch-build.log" 2>&1 || { echo "t137-switcher: this branch's sample build failed"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
cp "$root/board/e2e/fixture/state.json" "$tmp/board/e2e/fixture/state.json"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample >"$out/main-build.log" 2>&1 ) || { echo "t137-switcher: main's sample build failed"; exit 1; }
node e2e/t137-switcher.mjs "$out/switcher.txt" "$runs" "branch=$root/board/dist-sample" "main=$tmp/board/dist-sample"
