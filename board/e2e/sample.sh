#!/bin/sh
# The preview on the sample project, on the PC (browsers never run on the laptop): builds it (pnpm build:sample), runs
# sample-check.mjs and progress-check.mjs (PASS/FAIL per check, captures and recordings into <out>/sample), and copies the built preview into
# <out>/preview so it comes back with `--out` and can be published:
#   ringmaster heavy <label> --kind capture --on pc --out <out> sh board/e2e/sample.sh <out>
# <out> is relative to the repo root. Exits non-zero if the build or a check fails.
set -u
out=${1:-out/sample}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
pnpm build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"
checked=$?
# T33, T127: progression (strips, one card per code), captures into <out>/progress
node e2e/progress-check.mjs "$root/$out/progress" || checked=1
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
exit "$checked"
