#!/bin/sh
# T928: a run item with a `verify` and one without, on the base's build (the before frames) and this branch's (after), checked.
#   ringmaster heavy t928-capture --kind capture --on pc --out <dir> sh board/e2e/t928-pc.sh <base commit> [picture…]
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/$2.log" 2>&1 || { tail -20 "$tmp/$2.log"; return 1; }; }
mkdir "$tmp/base"
commit=${1:?base commit}; shift
git archive "$commit" | tar -x -C "$tmp/base"
build "$tmp/base" base & base=$!
build . build
wait $base
echo "before: $commit  after: $(git rev-parse HEAD)"
cd board
node e2e/t928.mjs "$tmp/base/board/dist" "$@"
