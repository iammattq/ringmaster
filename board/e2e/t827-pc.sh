#!/bin/sh
# T827: what a tap on a Flow lane opens, on this branch's build and on its base's.
#   ringmaster heavy t827-e2e --kind capture --on pc --out <dir> sh board/e2e/t827-pc.sh <base commit>
# `before <commit>`: the base's side alone; `after`: this branch's alone. PARTS: only those, "webkit-1440 chromium-390".
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$HEAVY_OUT/$2.log" 2>&1 || { tail -20 "$HEAVY_OUT/$2.log"; return 1; }; }
check() {
  bad=0; jobs=
  for e in chromium webkit; do for w in 390 1440; do
    case "${PARTS:-$e-$w}" in *$e-$w*) ;; *) continue;; esac
    timeout -k 5 600 node e2e/t827.mjs --engine=$e --width=$w "$@" >"$tmp/$e-$w.log" 2>&1 & jobs="$jobs $!:$e-$w"
  done; done
  for j in $jobs; do wait "${j%%:*}" || bad=1; cat "$tmp/${j#*:}.log"; done
  return $bad
}
case "${1:?base commit, before or after}" in
  after) base=; own=1;;
  before) base=$2; own=;;
  *) base=$1; own=1;;
esac
(cd board && pnpm install --frozen-lockfile --silent && pnpm exec playwright-core install webkit) >"$HEAVY_OUT/webkit.log" 2>&1 || { tail -5 "$HEAVY_OUT/webkit.log"; exit 1; }
[ -z "$own" ] || build . build
if [ -n "$base" ]; then mkdir "$tmp/base"; git archive "$base" | tar -x -C "$tmp/base"; build "$tmp/base" base; fi
cd board
[ -z "$base" ] || FIXTURE_DIST="$tmp/base/board/dist" check --before
[ -z "$own" ] || check
