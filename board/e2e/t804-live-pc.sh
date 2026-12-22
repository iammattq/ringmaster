#!/bin/sh
# T804's live round trip (t804-live.mjs) in one PC job: builds this tree's page, then answers on it through this tree's
# real board server over a scratch project.
#   ringmaster heavy t804-live --kind capture --on pc sh board/e2e/t804-live-pc.sh
set -eu
log=$(mktemp)
trap 'rm -f "$log"' EXIT
(cd board && pnpm install --frozen-lockfile --silent && pnpm build >"$log") || { tail -30 "$log"; exit 1; }
node board/e2e/t804-live.mjs board/dist
