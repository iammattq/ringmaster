#!/bin/sh
# The new shape beside its prototype (T535): shape-capture.mjs as one capture job on the PC (browsers never run on
# the laptop). The prototype is the designer's file (private/specs/T506-prototype.html: never in this repo, and not
# on the PC), so it goes in the job's environment, gzipped and base64'd. From your worktree:
#   SHAPE_PROTOTYPE_B64=$(gzip -c <data>/specs/T506-prototype.html | base64 -w0) HEAVY_ENV=SHAPE_PROTOTYPE_B64 \
#     ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/shape.sh <out> [frame…]
# Builds the page and runs the captures into <out> (the fixture server is started by the script, on a free port).
# Without the prototype it saves the board's side only.
set -u
out=${1:?usage: sh board/e2e/shape.sh <out> [frame…]}
shift
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build >/dev/null || exit 1
node e2e/shape-capture.mjs "$out" "$@"
