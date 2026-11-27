#!/bin/sh
# T144's capture, one job on the PC: ringmaster heavy t144 --kind capture --on pc --out <out> sh board/e2e/t144-pc.sh <out>
set -u
out=${1:?usage: t144-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.txt" 2>&1 || { tail -20 "$out/build.txt"; exit 1; }
node e2e/t144-check.mjs "$out" | tee "$out/colours.txt"
