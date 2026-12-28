#!/bin/sh
# T803: keys registered, ticked by their codes and saved, on the real server with Chromium's virtual authenticator (t803.mjs).
#   ringmaster heavy t803-live --kind capture --on pc --out <dir> sh board/e2e/t803-pc.sh
set -eu
log=$(mktemp); trap 'rm -f "$log"' EXIT
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
node board/e2e/t803.mjs board/dist
