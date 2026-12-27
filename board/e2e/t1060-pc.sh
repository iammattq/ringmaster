#!/bin/sh
# T1060: Build and Deploy as the map alone (t1060.mjs): the before pictures from another commit's build, the after ones and
# the checks from this tree's, both built and photographed at once.
#   ringmaster heavy t1060-shots --kind capture --on pc --out <dir> sh board/e2e/t1060-pc.sh <main's commit>
set -u
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log-$2" 2>&1 || { tail -30 "$tmp/log-$2"; return 1; }; }
echo "before: $(git rev-parse "$1"), after: $(git rev-parse HEAD) and this tree"
mkdir "$tmp/main" && git archive "$1" | tar -x -C "$tmp/main" || exit 1
build "$tmp/main" before & one=$!
build . after; two=$?
wait "$one" && [ "$two" = 0 ] || exit 1
cd board || exit 1
FIXTURE_DIST="$tmp/main/board/dist" node e2e/t1060.mjs --before & one=$!
node e2e/t1060.mjs; two=$?
wait "$one" && [ "$two" = 0 ]
