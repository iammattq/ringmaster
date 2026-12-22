#!/bin/sh
# T831: this branch's Flow checks, frames and transforms, and the same script on its base's build for the before side.
#   ringmaster heavy t831-e2e --kind capture --on pc --out <dir> sh board/e2e/t831-pc.sh <base commit>
# PARTS: only those, "webkit-1440 chromium-390"; FRAMES: only those pictures. `before <commit>`: the base's side alone. `t831` this branch's alone, its frames kept off the picture budget; `t816`, `t823`,
# `t815`, `t794`, `t790`, `t808`: those checks the same way, one after another.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
webkit() { (cd board && pnpm install --frozen-lockfile --silent && pnpm exec playwright-core install webkit) >"$HEAVY_OUT/webkit.log" 2>&1 || { tail -5 "$HEAVY_OUT/webkit.log"; return 1; }; }
# both engines at both widths at once, each its own browser and server; every one runs to its end
check() {
  bad=0; jobs=
  for e in chromium webkit; do for w in 390 1440; do
    case "${PARTS:-$e-$w}" in *$e-$w*) ;; *) continue;; esac
    timeout -k 5 300 node e2e/t831.mjs --engine=$e --width=$w "$@" >"$tmp/$e-$w.log" 2>&1 & jobs="$jobs $!:$e-$w"
  done; done
  for j in $jobs; do wait "${j%%:*}" || bad=1; cat "$tmp/${j#*:}.log"; done
  return $bad
}
case "${1:?base commit, before, t831, or other checks}" in
  t831) webkit; build . build; cd board; HEAVY_OUT="$tmp" check; exit;;
  t8*|t7*)
    build . build; cd board; bad=0
    for t in "$@"; do mkdir "$tmp/$t"; args=; [ "$t" != t808 ] || args="$tmp/$t dist"; HEAVY_OUT="$tmp/$t" node "e2e/$t.mjs" $args >"$tmp/$t.log" 2>&1 && echo "$t ok" || { bad=1; echo "$t FAILED"; tail -30 "$tmp/$t.log"; }; done
    exit $bad;;
  before) alone=1; base=$2;;
  *) alone=; base=$1;;
esac
webkit
mkdir "$tmp/base"
git archive "$base" | tar -x -C "$tmp/base"
if [ -z "$alone" ]; then build . build & after=$!; fi
build "$tmp/base" base
if [ -z "$alone" ]; then wait $after; fi
cd board
FIXTURE_DIST="$tmp/base/board/dist" check --before
if [ -z "$alone" ]; then check; fi
