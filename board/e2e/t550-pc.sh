#!/bin/sh
# T550's captures (Month's Done to main note: waiting now on its own line, no usable go time) and the board typecheck,
# in one job on the PC:
#   ringmaster heavy t550 --kind capture --on pc sh board/e2e/t550-pc.sh <out> <before-commit>
# Builds <before-commit>'s page (git archive of board and core) as "before" and this tree's as "after", then
# t550-capture.mjs into <out>, its lines into <out>/sample.txt, the board typecheck into <out>/types.txt. Exits non-zero
# if either failed.
set -u
out=${1:?usage: t550-pc.sh <out> <before-commit>}
before=${2:?usage: t550-pc.sh <out> <before-commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/after-build.log" 2>&1 || { echo "t550-pc: this tree's build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$before" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/before-build.log" 2>&1 || { echo "t550-pc: $before's build failed (before-build.log)"; exit 1; }
node e2e/t550-capture.mjs "$out" before="$tmp/board/dist" after=dist >"$out/sample.txt" 2>&1; fails=$?
cat "$out/sample.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
tail -20 "$out/types.txt"
echo "t550-pc: capture $fails, types $types"
[ "$fails" -eq 0 ] && [ "$types" -eq 0 ]
