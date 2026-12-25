#!/bin/sh
# T975: a repo's own commands, and Git checks that aren't on: this branch's board, served by its own core/board/server.mjs
# (new screens, no before), and what the terminal says.
#   ringmaster heavy t975-capture --kind capture --on pc --out <dir> sh board/e2e/t975-pc.sh
set -eu
log=$(mktemp)
trap 'rm -f "$log"' EXIT
echo "after: $(git rev-parse HEAD)"
cd board
{ pnpm install --frozen-lockfile --silent && pnpm build; } >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
node e2e/t975.mjs
