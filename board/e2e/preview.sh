#!/bin/sh
# Builds the sample preview on the PC and leaves it in <out> (default private/tasks/reports/PREVIEW), for copying into
# the previews folder:  ringmaster heavy <label> --kind build --on pc --out <out> sh board/e2e/preview.sh <out>
set -eu
out=${1:-private/tasks/reports/PREVIEW}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
cd "$root/board"
pnpm install --frozen-lockfile --silent
pnpm run build:sample >/dev/null
rm -rf "$out"
mkdir -p "$(dirname "$out")"
cp -r dist-sample "$out"
