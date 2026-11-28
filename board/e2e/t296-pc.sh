#!/bin/sh
# T296's capture, one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t296 --kind capture --on pc --out <out> sh board/e2e/t296-pc.sh <out> [before|after]
# Builds the page into board/dist and runs t296-check.mjs against the real board server into <out>. "before" runs on a
# commit of main's tree with only these two scripts added, and expects main's red mark on the dismissed alarm.
set -u
out=${1:?usage: t296-pc.sh <out> [before|after]}
tag=${2:-after}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec vite build >"$out/build-$tag.txt" 2>&1 || { tail -20 "$out/build-$tag.txt"; exit 1; }
T296_TAG=$tag T296_EXPECT=$tag node e2e/t296-check.mjs "$out"
