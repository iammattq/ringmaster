#!/bin/sh
# T79's checks in one PC job: the harness suite and the board typecheck; this tree's sample preview and main's
# (T79_MAIN, a commit; its api.ts taken from this tree so ?pair works there too) through t79-check.mjs into <out>/t79
# (PASS/FAIL, 2x captures beside main's); and the preview into <out>/preview.
#   T79_MAIN=<commit> HEAVY_ENV=T79_MAIN ringmaster heavy t79 --kind capture --on pc --out <out> sh board/e2e/t79.sh <out>
set -u
out=${1:-out/t79}
main=${T79_MAIN:?set T79_MAIN to the main commit}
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
echo "== t79-check"
node e2e/t79-check.mjs "$root/$out/t79" "$work/after" "$work/main/board/dist-sample"
t79=$?
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "suite=$suite types=$types t79=$t79"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t79" -eq 0 ]
