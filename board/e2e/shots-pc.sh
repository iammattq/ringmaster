#!/bin/sh
# Pictures by recipe on the PC (shots.mjs, README.md; browsers never run on the laptop): builds the board, then takes them.
#   ringmaster heavy t17-after  --kind capture --on pc --out <tasks>/reports/T17 --resume sh board/e2e/shots-pc.sh
#   ringmaster heavy t17-before --kind capture --on pc --out <tasks>/reports/T17 --resume sh board/e2e/shots-pc.sh --before "$(git rev-parse main)"
# The recipe is <out>/shots.json (--resume sends the folder along), or a path in the tree given first.
# After: this tree's board. Before: that commit's board, unpacked and built in a scratch folder, with this tree's tool.
set -eu
recipe=${HEAVY_OUT:-.}/shots.json
case "${1:-}" in ''|--before) ;; *) recipe=$1; shift ;; esac
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
build() { (cd "$1/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$tmp/log" 2>&1 || { tail -30 "$tmp/log"; return 1; }; }
if [ "${1:-}" = --before ]; then
  echo "before: $(git -C "$root" rev-parse "$2")"
  mkdir "$tmp/main"
  git -C "$root" archive "$2" | tar -x -C "$tmp/main"
  build "$tmp/main"
  (cd "$root/board" && pnpm install --frozen-lockfile --silent)
  node "$root/board/e2e/shots.mjs" "$recipe" --side before --root "$tmp/main"
  exit
fi
echo "after: $(git -C "$root" rev-parse HEAD)"
build "$root"
node "$root/board/e2e/shots.mjs" "$recipe"
