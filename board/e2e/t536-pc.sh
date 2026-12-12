#!/bin/sh
# T536's frames and the board typecheck, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t536 --kind capture --on pc --out <out> sh board/e2e/t536-pc.sh <out> [<notes dir>]
# Builds this tree's sample page (its tsc run is the board typecheck: <out>/build.txt), then t536-check.mjs into
# <out>: the Release dialog's notes line, and a notes file and the index opened from the real server's address.
# <notes dir>: real notes saved in the tree (untracked: a private knowledge base), else invented ones.
set -u
out=${1:?usage: t536-pc.sh <out> [<notes dir>]}
notes=${2:-}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
if [ -n "$notes" ]; then case "$notes" in /*) ;; *) notes="$root/$notes" ;; esac; fi
mkdir -p "$out"
(cd "$root" && pnpm install --frozen-lockfile --silent) || exit 1
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build.txt" 2>&1 || { echo "t536-pc: the build (and its typecheck) failed"; tail -30 "$out/build.txt"; exit 1; }
echo "t536-pc: board typecheck and sample build passed"
if [ -n "$notes" ]; then node e2e/t536-check.mjs "$out" dist-sample "$notes"; else node e2e/t536-check.mjs "$out" dist-sample; fi
