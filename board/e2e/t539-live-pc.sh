#!/bin/sh
# T539 step 12: the track on the real board's state, on the PC. The state is the designer's data (never in git, not on
# the PC), so it goes in the job's environment, gzipped and base64'd, and stands in for the `ideas-many` fixture for
# this run only. From your worktree, with <state.json> read by this branch's readState (read-only) and trimmed:
#   SHAPE_LIVE_B64=$(gzip -c <state.json> | base64 -w0) HEAVY_ENV=SHAPE_LIVE_B64 \
#     ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/t539-live-pc.sh <out> <idea>,<idea>
set -u
out=${1:?usage: sh board/e2e/t539-live-pc.sh <out> <idea>,<idea>}
ideas=${2:?the ideas to show, comma-separated}
here=$(cd "$(dirname "$0")" && pwd)
f=$here/fixture/ideas-many.json
[ -n "${SHAPE_LIVE_B64:-}" ] || { echo "t539-live-pc: no SHAPE_LIVE_B64"; exit 2; }
cp "$f" "$f.keep" && trap 'mv "$f.keep" "$f"' EXIT
printf %s "$SHAPE_LIVE_B64" | base64 -d | gunzip >"$f" || exit 1
SHAPE_LIVE=$ideas sh "$here/shape.sh" "$out" live-track live-release live-track-2
