#!/bin/sh
# T683's captures (open W-blind alarm dialog, 1440 dark) in one PC job: ringmaster heavy t683 --kind capture --on pc --out <out> sh board/e2e/t683-pc.sh <out>
set -u
out=${1:?usage: t683-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t683-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t683-capture.mjs "$out/captures"
