#!/bin/sh
# T33's progression checks alone, on the PC (browsers never run on the laptop): builds the sample preview and runs
# progress-check.mjs, captures into <out>/progress. sample.sh runs the same check with the rest.
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/progress.sh <out>
set -u
out=${1:-out/progress}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
pnpm build:sample >/dev/null || exit 1
node e2e/progress-check.mjs "$root/$out/progress"
