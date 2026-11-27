#!/bin/sh
# T35's captures in one PC job: builds the sample preview, then t35-capture.mjs into <out>: light and dark, before / after
# / candidates, with colours and contrast ratios (numbers.json).
#   ringmaster heavy t35-caps --kind capture --on pc --out <out> sh board/e2e/t35.sh <out>
set -eu
out=${1:-private/tasks/reports/T35}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board"
pnpm install --frozen-lockfile --silent
pnpm run build:sample >/dev/null
node e2e/t35-capture.mjs "$root/$out"
