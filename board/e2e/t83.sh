#!/bin/sh
# T83's checks in one PC job: the harness suite and the board typecheck; this tree's sample preview and main's
# (T83_MAIN, a commit; its api.ts taken from this tree) through t83-check.mjs into <out>/t83 (PASS/FAIL, before/after
# captures at 402 and the header at 2x); and the preview into <out>/preview.
#   T83_MAIN=<commit> HEAVY_ENV=T83_MAIN ringmaster heavy t83 --kind capture --on pc --out <out> sh board/e2e/t83.sh <out>
set -u
out=${1:-out/t83}
main=${T83_MAIN:?set T83_MAIN to the main commit}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== harness suite"
pnpm exec vitest run --maxWorkers=2 >"$root/$out/suite.log" 2>&1
suite=$?
tail -n 8 "$root/$out/suite.log"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== board typecheck"
pnpm exec tsc --noEmit -p .
types=$?
pnpm build:sample >/dev/null || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -r dist-sample "$work/after"
mkdir "$work/main"
git -C "$root" archive "$main" board core | tar -x -C "$work/main" || exit 1
cp src/api.ts "$work/main/board/src/api.ts"
ln -s "$root/board/node_modules" "$work/main/board/node_modules"
(cd "$work/main/board" && npx vite build --mode sample --base ./ --outDir dist-sample >/dev/null) || exit 1
echo "== t83-check"
node e2e/t83-check.mjs "$root/$out/t83" "$work/after" "$work/main/board/dist-sample"
t83=$?
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "suite=$suite types=$types t83=$t83"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t83" -eq 0 ]
