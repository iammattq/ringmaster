#!/bin/sh
# T1055: on a computer's Ideas, For you and the approvals are where Build and Deploy has them (t1055.mjs).
#   ringmaster heavy t1055-check --kind capture --on pc --out <dir> sh board/e2e/t1055-pc.sh [--only=<name,…>]
#   … sh board/e2e/t1055-pc.sh --shots|--clips [--only=<name,…>]
#   … sh board/e2e/t1055-pc.sh --before <commit> --shots   the board as it was, from this branch's script: the before pictures
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/was"
  git archive "$2" | tar -x -C "$tmp/was"
  shift 2; set -- --before "$@"
  build "$tmp/was"
  (cd board && pnpm install --frozen-lockfile --silent && FIXTURE_DIST="$tmp/was/board/dist" node e2e/t1055.mjs "$@")
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
cd board && node e2e/t1055.mjs "$@"
