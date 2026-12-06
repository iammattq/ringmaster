#!/bin/sh
# T506 captures and checks (a card keeps its + conversation), in one job on the PC:
#   ringmaster heavy t506 --kind capture --on pc --out <out> sh board/e2e/t506-pc.sh <out> <main commit | tar of its board and core | -> [<live snapshot tar>]
# 1. this tree's page (pnpm build): t506-capture.mjs after into <out>/captures;
# 2. <main commit>'s page (git archive, built in a temp dir) on main's own fixture and fixture server (T506_E2E):
#    this tree's t506-capture.mjs before into <out>/captures.
# 3. with a live snapshot tar (project/, state/, machine.json): t506-capture.mjs live, this tree's own board server on it.
# Exits non-zero if the after or live run failed (main's run is shots only).
set -u
out=${1:?usage: t506-pc.sh <out> <main commit>}
base=${2:?usage: t506-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t506-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t506-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; after=$?
# 3. a tar of a snapshot of the live data (review r1): this tree's board server on it, live into <out>/captures
live=0
if [ -n "${3:-}" ]; then
  snap="$3"; case "$snap" in /*) ;; *) snap="$root/$snap" ;; esac
  mkdir -p "$tmp/snap" && tar -xf "$snap" -C "$tmp/snap"
  node e2e/t506-capture.mjs "$out/captures" dist live "$tmp/snap" >"$out/live.txt" 2>&1; live=$?
  cat "$out/live.txt"
fi
# the PC's copy of the tree has no git: a tar of main's board and core (git archive) can stand in for the commit; "-"
# skips main's run (a retake of the after and live shots only)
if [ "$base" != "-" ]; then
  case "$base" in /*) ;; *) [ -f "$root/$base" ] && base="$root/$base" ;; esac
  if [ -f "$base" ]; then tar -xf "$base" -C "$tmp"; else git -C "$root" archive "$base" board core | tar -x -C "$tmp"; fi
  if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); then
    T506_E2E="$tmp/board/e2e" node e2e/t506-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1
  else echo "t506-pc: main's build failed"; fi
  cat "$out/before.txt"
fi
cat "$out/after.txt"
echo "t506-pc: after $after, live $live"
[ "$after" -eq 0 ] && [ "$live" -eq 0 ]
