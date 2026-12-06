#!/bin/sh
# T482's captures and checks (the + window's tabs, the carry, a new card's first bubble), in one job on the PC:
#   ringmaster heavy t482 --kind capture --on pc --out <out> sh board/e2e/t482-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t482-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t482-capture.mjs before into <out>/captures.
# Exits non-zero if the after run failed (main's run is shots only).
set -u
out=${1:?usage: t482-pc.sh <out> <main commit>}
base=${2:?usage: t482-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t482-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t482-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t482-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1
else echo "t482-pc: main's build failed"; fi
cat "$out/after.txt"; cat "$out/before.txt"
echo "t482-pc: after $after"
[ "$after" -eq 0 ]
