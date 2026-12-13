#!/bin/sh
# T652's capture (Metrics' breakages with the project's line) and the board typecheck, in one job on the PC:
#   ringmaster heavy t652 --kind capture --on pc --out <out> sh board/e2e/t652-pc.sh <out>
set -u
out=${1:?usage: t652-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t652-pc: build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t652-capture.mjs "$out/captures" dist >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
tail -20 "$out/types.txt"
echo "t652-pc: captures $captures, types $types"
[ "$captures" -eq 0 ] && [ "$types" -eq 0 ]
