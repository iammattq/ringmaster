#!/bin/sh
# T158's capture (the strip debug readout after a swipe), in one job on the PC:
#   ringmaster heavy t158 --kind capture --on pc --out <out> sh board/e2e/t158-pc.sh <out>
set -u
out=${1:?usage: t158-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t158-pc: the sample build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t158-capture.mjs dist-sample "$out"
