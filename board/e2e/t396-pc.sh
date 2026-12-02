#!/bin/sh
# T396's captures and checks (images on every answer), in one job on the PC:
#   ringmaster heavy t396 --kind capture --on pc --out <out> sh board/e2e/t396-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build, which typechecks the board first): t396-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t396-capture.mjs before into <out>/captures;
# Each step runs regardless; exits non-zero if a counted step failed (main's run is shots only).
set -u
out=${1:?usage: t396-pc.sh <out> <main commit>}
base=${2:?usage: t396-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t396-pc: the build (with its typecheck) failed"; tail -30 "$out/build.log"; exit 1; }
after=0 before=0
node e2e/t396-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t396-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t396-pc: main's build failed"; fi
cat "$out/after.txt"; tail -3 "$out/before.txt"
echo "t396-pc: after $after, main's shots $before (build and board typecheck passed)"
[ "$after" -eq 0 ]
