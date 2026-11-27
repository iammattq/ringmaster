#!/bin/sh
# T190: the startup ground to the edges, before (main) and after, in one job on the PC:
#   ringmaster heavy t190 --kind capture --on pc --out <out> sh board/e2e/t190-pc.sh <out> <main commit>
set -u
out=${1:?usage: t190-pc.sh <out> <main commit>}
base=${2:?usage: t190-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t190-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t190-capture.mjs dist "$out/after"; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node "$root/board/e2e/t190-capture.mjs" "$tmp/board/dist" "$out/before" before; before=$?
else before=1; echo "t190-pc: main's build failed"; fi
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
echo "t190-pc: after $after, before $before, types $types"
[ "$after" -eq 0 ] && [ "$before" -eq 0 ] && [ "$types" -eq 0 ]
