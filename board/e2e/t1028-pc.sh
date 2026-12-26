#!/bin/sh
# T1028: this branch's board built, then its live check and pictures (t1028.mjs) on it.
#   ringmaster heavy t1028-capture --kind capture --on pc --out <dir> sh board/e2e/t1028-pc.sh [--shots row-390-dark] [--no-clip]
set -eu
log=$(mktemp)
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
rm -f "$log"
node board/e2e/t1028.mjs board/dist "$@"
