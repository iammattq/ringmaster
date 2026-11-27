#!/bin/sh
# T145's capture, one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t145-capture --kind capture --on pc --out <out> sh board/e2e/t145-pc.sh <out>
# This branch's sample build, then t145-capture.mjs (the Ideas head at 1440 beside the phone 402 pill, light and dark)
# into <out>/captures. Exits non-zero if the build or a check failed.
set -u
out=${1:?usage: t145-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t145-pc: the sample build failed"; exit 1; }
node e2e/t145-capture.mjs dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
echo "t145-pc: captures $captures"
[ "$captures" -eq 0 ]
