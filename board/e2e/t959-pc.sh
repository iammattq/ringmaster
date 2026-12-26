#!/bin/sh
# T959: Add a project, main's board beside this branch's, each served by its own core/board/server.mjs.
#   ringmaster heavy t959-capture --kind capture --on pc --out <dir> --resume sh board/e2e/t959-pc.sh <main's commit> [frames [commit]]
# With [frames] only this branch's board runs, and only those pictures are taken (t959.mjs); with [commit] too, an
# earlier one of this branch, its board gives the before of add-project-short.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -30 "$tmp/$2.log"; return 1; }; }
commit=${1:?base commit}
if [ -n "${2:-}" ]; then
  echo "after: $(git rev-parse HEAD)"
  if [ -n "${3:-}" ]; then
    echo "before: $(git rev-parse "$3")"
    mkdir "$tmp/base"
    git archive "$3" | tar -x -C "$tmp/base"
    build "$tmp/base" base
  fi
  build . build
  cd board
  [ -z "${3:-}" ] || node e2e/t959.mjs "$tmp/base" before "$2"
  node e2e/t959.mjs "$(cd .. && pwd)" after "$2"
  exit
fi
echo "before: $(git rev-parse "$commit")"
echo "after: $(git rev-parse HEAD)"
mkdir "$tmp/base"
git archive "$commit" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
bad=0
build . build || bad=1
wait $base || bad=1
[ $bad = 0 ]
cd board
node e2e/t959.mjs "$tmp/base" before & before=$!
node e2e/t959.mjs "$(cd .. && pwd)" after || bad=1
wait $before || bad=1
exit $bad
