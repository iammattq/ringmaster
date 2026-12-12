#!/bin/sh
# T629's captures (Release… on the version's line), before and after, in one job on the PC:
#   ringmaster heavy t629 --kind capture --on pc --out <out> sh board/e2e/t629-pc.sh <out> <main commit>
# 1. <main commit>'s page and fixture server (git archive, built in a temp dir), this tree's script: the -before frames;
# 2. this tree's page (pnpm build) on the fixture server: the -after frames, checked against main's numbers.
set -u
out=${1:?usage: t629-pc.sh <out> <main commit>}
base=${2:?usage: t629-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
( cd "$root/board" && pnpm install --frozen-lockfile --silent ) || exit 1
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node "$root/board/e2e/t629-capture.mjs" "$out/captures" "$tmp" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t629-pc: main's build failed"; fi
cat "$out/before.txt"
cd "$root/board" || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t629-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t629-capture.mjs "$out/captures" "$root" dist after >"$out/after.txt" 2>&1; after=$?
cat "$out/after.txt"
echo "t629-pc: after $after, main's shots $before"
[ "$after" -eq 0 ]
