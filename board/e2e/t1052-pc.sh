#!/bin/sh
# T1052: a press outside closes a window that only informs, never one that needs a response (t1052.mjs).
#   ringmaster heavy t1052-check --kind capture --on pc --out <dir> sh board/e2e/t1052-pc.sh [--only=<name,…>] [--clips]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "commit: $(git rev-parse HEAD)"
(cd board && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; exit 1; }
cd board && node e2e/t1052.mjs "$@"
