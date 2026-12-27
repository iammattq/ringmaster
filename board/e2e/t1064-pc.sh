#!/bin/sh
# T1064: every stop's list on the Flow map and the Arrange button (t1064.mjs): main's build for the before pictures and this
# tree's for the rest, both built and run at once.
#   ringmaster heavy t1064-shots --kind capture --on pc --out <dir> sh board/e2e/t1064-pc.sh shots <main's commit>
#   ringmaster heavy t1064-check --kind capture --on pc sh board/e2e/t1064-pc.sh check
#   … sh board/e2e/t1064-pc.sh <t1064.mjs's own flags>
set -u
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log-$2" 2>&1 || { tail -30 "$tmp/log-$2"; return 1; }; }
echo "after: $(git rev-parse HEAD) and this tree"
case "${1:-check}" in
  shots)
    echo "before: $(git rev-parse "$2")"
    mkdir "$tmp/main" && git archive "$2" | tar -x -C "$tmp/main" || exit 1
    build "$tmp/main" before & one=$!
    build . after; two=$?
    wait "$one" && [ "$two" = 0 ] || exit 1
    cd board || exit 1
    FIXTURE_DIST="$tmp/main/board/dist" node e2e/t1064.mjs --shots --before & one=$!
    node e2e/t1064.mjs --shots & two=$!
    node e2e/t1064.mjs --clips; three=$?
    wait "$one"; one=$?; wait "$two" && [ "$one" = 0 ] && [ "$three" = 0 ] ;;
  check)
    build . after || exit 1
    cd board || exit 1
    node e2e/t1064.mjs & one=$!
    node e2e/t1064.mjs --many; two=$?
    wait "$one" && [ "$two" = 0 ] ;;
  *) build . after && cd board && node e2e/t1064.mjs "$@" ;;
esac
