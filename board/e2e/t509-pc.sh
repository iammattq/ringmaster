#!/bin/sh
# T509's captures (a look showing its card's concepts: the design-intent call-out and a concept's diff), with the board typecheck, in one job on the PC:
#   ringmaster heavy t509 --kind capture --on pc --out <out> sh board/e2e/t509-pc.sh <out> <main commit>
# 1. this tree's page (pnpm build): t509-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir): this tree's t509-capture.mjs before into <out>/captures;
# 3. the board typecheck into <out>/types.txt. Exits non-zero if the after or the typecheck failed.
set -u
out=${1:?usage: t509-pc.sh <out> <main commit>}
base=${2:?usage: t509-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t509-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
after=0 before=0 types=0
node e2e/t509-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
  node e2e/t509-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; before=$?
else before=1; echo "t509-pc: main's build failed"; fi
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
echo "tsc --noEmit -p board: exit $types" >>"$out/types.txt"
cat "$out/after.txt"; cat "$out/before.txt"; tail -5 "$out/types.txt"
echo "t509-pc: after $after, main's shots $before, types $types"
[ "$after" -eq 0 ] && [ "$types" -eq 0 ]
