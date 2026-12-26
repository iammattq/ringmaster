#!/bin/sh
# T1011: the approvals tray, live on the real server with Chromium's virtual authenticator (t1011.mjs).
#   ringmaster heavy t1011-live --kind capture --on pc --out <dir> sh board/e2e/t1011-pc.sh
#   … sh board/e2e/t1011-pc.sh --before <main's commit> ['--shots=<regex>']   main's page, just before the press
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/main"
  git archive "$2" | tar -x -C "$tmp/main"
  shift 2; set -- --before "$@"
  build "$tmp/main"
  (cd board && pnpm install --frozen-lockfile --silent)
  node board/e2e/t1011.mjs "$tmp/main/board/dist" "$@"
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
node board/e2e/t1011.mjs board/dist "$@"
