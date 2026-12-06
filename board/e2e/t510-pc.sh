#!/bin/sh
# T510's captures (each In progress card's status line, on a snapshot of the live board's state), in one job on the PC:
#   ringmaster heavy t510 --kind capture --on pc --out <out> sh board/e2e/t510-pc.sh <out> <state.json> <tar of main's board and core>
# The state: this tree's readState of the real project, written on the laptop (it lives there). Builds main's page from
# the tar (git archive main board core: the PC's copy has no main) as "before" and this tree's as "after", then
# t510-capture.mjs into <out>/captures; lines into <out>/captures.txt; the board's typecheck into <out>/types.txt.
set -u
out=${1:?usage: t510-pc.sh <out> <state.json> <main tar>}
snap=${2:?state.json}
base=${3:?main tar}
root=$(cd "$(dirname "$0")/../.." && pwd)
for v in out snap base; do eval "x=\$$v"; case "$x" in /*) ;; *) eval "$v=\"$root/$x\"" ;; esac; done
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/after-build.log" 2>&1 || { echo "t510-pc: this tree's build failed"; tail -20 "$out/after-build.log"; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tar -xf "$base" -C "$tmp" || exit 1
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/before-build.log" 2>&1 || { echo "t510-pc: main's build failed (before-build.log)"; exit 1; }
node e2e/t510-capture.mjs "$out/captures" "$snap" before="$tmp/board/dist" after=dist >"$out/captures.txt" 2>&1; captures=$?
cat "$out/captures.txt"
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
tail -20 "$out/types.txt"
echo "t510-pc: captures $captures, types $types"
[ "$captures" -eq 0 ] && [ "$types" -eq 0 ]
