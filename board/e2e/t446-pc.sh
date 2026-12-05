#!/bin/sh
# T446's captures (a compacting member's card beside one at a permission prompt; 1440 and 390, dark and light), in one
# PC job:
#   ringmaster heavy t446 --kind capture --on pc --out <out> sh board/e2e/t446-pc.sh <out> <before|after>
# Builds this tree's page, then runs e2e/t446-capture.mjs (its own fixture server) into <out>/captures. "before" runs on
# a commit of main's tree with only these two scripts added.
set -u
out=${1:?usage: t446-pc.sh <out> <before|after>}
tag=${2:?usage: t446-pc.sh <out> <before|after>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build-$tag.log" 2>&1 || { echo "t446-pc: the build failed"; tail -20 "$out/build-$tag.log"; exit 1; }
node e2e/t446-capture.mjs "$out/captures" "$tag"
