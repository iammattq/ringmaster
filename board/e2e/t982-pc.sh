#!/bin/sh
# T982: what an idea that waits on the designer shows when it is opened, beside <commit>'s board.
#   ringmaster heavy t982-capture --kind capture --on pc --out <dir> sh board/e2e/t982-pc.sh <the commit before> [--shots=<item>-<open>,…]
# `site <address>` instead of the commit: this branch's boards to press, in <dir>/site, to publish; the study look links to <address>.
# `now` instead of the commit: this tree alone, failing on nothing.
set -eu
from=$1; shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm "${3:-build}") >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
if [ "$from" = site ]; then
  build . demo build:demo; rm -rf "$HEAVY_OUT/site"
  cd board; T982_PAGE=${1:?the address of the study page} node e2e/t982.mjs "--site=$HEAVY_OUT/site"; echo "site: $(git rev-parse HEAD)"; exit
fi
if [ "$from" = now ]; then build . build; cd board; node e2e/t982.mjs --before "$@"; exit; fi
echo "before: $(git rev-parse "$from")  after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$from" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
ok=0; build . build || ok=1
wait $base || ok=1
[ $ok = 0 ] || exit 1
cd board
FIXTURE_DIST="$tmp/base/board/dist" T982_CORE="$tmp/base/core" node e2e/t982.mjs --before "$@" & old=$!
r=0
node e2e/t982.mjs "$@" || r=$?
wait $old || r=$?
exit $r
