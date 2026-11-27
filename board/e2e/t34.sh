#!/bin/sh
# T34's board check in one PC job: builds this tree's sample preview and main's (T34_MAIN, a commit), runs
# t34-check.mjs on both into <out>/t34 (PASS/FAIL, captures after and before), and copies the preview into <out>/preview.
#   T34_MAIN=<commit> HEAVY_ENV=T34_MAIN ringmaster heavy t34-board --kind capture --on pc --out <out> sh board/e2e/t34.sh <out>
set -u
out=${1:-out/t34}
main=${T34_MAIN:?set T34_MAIN to the main commit}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build:sample >/dev/null || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -r dist-sample "$work/after"
mkdir "$work/main"
git -C "$root" archive "$main" board core | tar -x -C "$work/main" || exit 1
ln -s "$root/board/node_modules" "$work/main/board/node_modules"
(cd "$work/main/board" && npx vite build --mode sample --base ./ --outDir dist-sample >/dev/null) || exit 1
node e2e/t34-check.mjs "$root/$out/t34" "$work/after" "$work/main/board/dist-sample"
checked=$?
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
exit "$checked"
