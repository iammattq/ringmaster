#!/bin/sh
# T325's captures and checks (Needs work on a paired look ends the pair), in one job on the PC:
#   ringmaster heavy t325 --kind capture --on pc --out <out> sh board/e2e/t325-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t325-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t325-capture.mjs, copied into main's e2e so it
#    runs main's fixture server (main's apply.mjs: the decide stays), before into <out>/captures.
# Exits non-zero if the after run failed (main's run is shots only).
set -u
out=${1:?usage: t325-pc.sh <out> <main commit>}
base=${2:?usage: t325-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t325-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0
node e2e/t325-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  cp e2e/t325-capture.mjs "$tmp/board/e2e/"
  ( cd "$tmp/board" && node e2e/t325-capture.mjs "$out/captures" dist before ) >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t325-pc: main's build failed"; fi
cat "$out/after.txt"; cat "$out/before.txt"
echo "t325-pc: after $after, main's shots $before"
[ "$after" -eq 0 ]
