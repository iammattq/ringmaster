#!/bin/sh
# T834: cards gliding along the Flow map's lanes on a fast clock, checked and pictured, beside main's build; then the
# phone's frames with 12 cards, each build alone.
#   ringmaster heavy t834-e2e --kind capture --on pc --out <dir> sh board/e2e/t834-pc.sh <main's commit>
# With this project's own board too (the designer's data, never in git), in the job's environment as t824-pc.sh's:
#   T834_LIVE_B64=$(gzip -c <state.json> | base64 -w0) HEAVY_ENV=T834_LIVE_B64 ringmaster heavy …
# <state.json>: the board's state trimmed, with recordedAt
# After the commit, `--only=…` for the before's pictures and another for the after's: a retake, without the frames.
# `t834` instead of the commit: the checks alone, no pictures.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
if [ "${1:?base commit, or t834}" = t834 ]; then
  build . build
  cd board
  HEAVY_OUT="$tmp" node e2e/t834.mjs --check
  exit
fi
mkdir "$tmp/base"
git archive "$1" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
cd board
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t834.mjs --before ${2:-} & before=$!
node e2e/t834.mjs ${3:-} && rc=0 || rc=$?
wait $before
if [ -n "${2:-}" ]; then exit $rc; fi
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t834.mjs --before --frames
node e2e/t834.mjs --frames
exit $rc
