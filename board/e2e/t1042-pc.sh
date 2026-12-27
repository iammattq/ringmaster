#!/bin/sh
# T1042: this branch's board built, then its presses in a real browser, the pictures and the clip (t1042.mjs).
#   ringmaster heavy t1042-capture --kind capture --on pc --out <dir> sh board/e2e/t1042-pc.sh [--shots making-390-dark] [--no-clip] [--no-check]
set -eu
log=$(mktemp)
trap 'rm -f "$log"' EXIT
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
node board/e2e/t1042.mjs "$@"
