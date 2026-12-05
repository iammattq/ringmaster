#!/bin/sh
# T440's captures (W-blind on the board; 1440 and 390, dark and light), in one PC job:
#   ringmaster heavy t440 --kind capture --on pc --out <out> sh board/e2e/t440-pc.sh <out>
# Builds this tree's page, then runs e2e/t440-capture.mjs (its own fixture server) into <out>/captures.
set -u
out=${1:?usage: t440-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t440-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t440-capture.mjs "$out/captures"
