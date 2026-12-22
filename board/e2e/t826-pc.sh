#!/bin/sh
# T826: this branch's Flow name checks and after frames, and the same script on its base's build for the before frames.
#   ringmaster heavy t826-e2e --kind capture --on pc --out <dir> sh board/e2e/t826-pc.sh dd5f2ecf
# `dd5f2ecf check`: the checks alone, on both sides, their frames kept off the picture budget. `dd5f2ecf --frames=390,700`: this side's checks and those widths' after frames, no base; `both` after it: the base's before frames too.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
case "${2:-} ${3:-}" in --frames=*" ")
  build . build
  cd board
  exec node e2e/t826.mjs "$2";;
esac
mkdir "$tmp/base"
git archive "${1:?base commit}" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
if [ "${2:-}" = check ]; then HEAVY_OUT="$tmp"; export HEAVY_OUT; fi
cd board
ls ~/.cache/ms-playwright 2>/dev/null | grep webkit >/dev/null || pnpm exec playwright-core install webkit
FIXTURE_DIST="$tmp/base/board/dist" node e2e/t826.mjs --before ${3:+"$2"} & before=$!
after=0
node e2e/t826.mjs ${3:+"$2"} || after=$?
wait $before
exit $after
