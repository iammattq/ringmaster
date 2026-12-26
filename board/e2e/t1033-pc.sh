#!/bin/sh
# T1033: the approvals’ green button, live on the real server with Chromium’s virtual authenticator (t1033.mjs).
#   ringmaster heavy t1033-live --kind capture --on pc --out <dir> sh board/e2e/t1033-pc.sh [--shots] [--clip] [--only=<part,…>]
#   … sh board/e2e/t1033-pc.sh --before <main's commit> --shots   main's page with its tray folded: the before pictures
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git rev-parse "$2")"
  mkdir "$tmp/main"
  git archive "$2" | tar -x -C "$tmp/main"
  shift 2; set -- --before "$@"
  build "$tmp/main"
  (cd board && pnpm install --frozen-lockfile --silent)
  node board/e2e/t1033.mjs "$tmp/main/board/dist" "$@"
  exit
fi
echo "commit: $(git rev-parse HEAD)"
build .
case " $* " in *--only=*|*--clip*) node board/e2e/t1033.mjs board/dist "$@"; exit;; esac
# one build, then every part side by side, each on its own board
parts="closed narrow chat foot motion sends"
for part in $parts; do (node board/e2e/t1033.mjs board/dist "--only=$part" "$@" >"$tmp/$part.log" 2>&1 && echo pass >"$tmp/$part.ok") & done
wait
bad=0
for part in $parts; do echo "== $part"; grep -v '^board: ' "$tmp/$part.log" || true; [ -f "$tmp/$part.ok" ] || bad=1; done
exit $bad
