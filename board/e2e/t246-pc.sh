#!/bin/sh
# T246's round-1 frames (the demo reel: the storyboard and the stills), in one job on the PC:
#   ringmaster heavy t246-round1 --kind capture --on pc --out <out> sh board/e2e/t246-pc.sh <out>
# Builds this tree's page, then t246-capture.mjs into <out> (app/, raw/, stills/, storyboard/, results.txt).
set -u
out=${1:?usage: t246-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t246-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t246-capture.mjs "$out" dist; code=$?
echo "t246-pc: capture $code"
exit $code
