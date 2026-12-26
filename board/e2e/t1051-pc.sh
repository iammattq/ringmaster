#!/bin/sh
# T1051: Queued's fan of cards, the window a press opens, and the press on the empty canvas (t1051.mjs).
#   ringmaster heavy t1051-check --kind capture --on pc --out <dir> sh board/e2e/t1051-pc.sh [--only=<name,…>]
#   … sh board/e2e/t1051-pc.sh --shots|--clips [--only=<name,…>]
#   … sh board/e2e/t1051-pc.sh --before <main's commit> --shots   main's page, from this branch's script: the before pictures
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
  (cd board && pnpm install --frozen-lockfile --silent && FIXTURE_DIST="$tmp/main/board/dist" node e2e/t1051.mjs "$@")
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
cd board && node e2e/t1051.mjs "$@"
