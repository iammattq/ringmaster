#!/bin/sh
# T52's checks in one PC job: the harness suite and the board typecheck; this tree's sample preview and main's
# (T52_MAIN, a commit) through t52-check.mjs into <out>/t52 (PASS/FAIL, contrast, captures beside main's); T33's
# progress-check.mjs into <out>/progress; the board's interaction checks (pc.sh) into <out>/wb2; and the preview into
# <out>/preview.
#   T52_MAIN=<commit> HEAVY_ENV=T52_MAIN ringmaster heavy t52 --kind capture --on pc --out <out> sh board/e2e/t52.sh <out>
set -u
out=${1:-out/t52}
main=${T52_MAIN:?set T52_MAIN to the main commit}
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
ln -s "$root/board/node_modules" "$work/main/board/node_modules"
(cd "$work/main/board" && npx vite build --mode sample --base ./ --outDir dist-sample >/dev/null) || exit 1
echo "== t52-check"
node e2e/t52-check.mjs "$root/$out/t52" "$work/after" "$work/main/board/dist-sample"
t52=$?
echo "== progress-check (T33)"
node e2e/progress-check.mjs "$root/$out/progress"
progress=$?
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "== pc.sh (interactions)"
sh e2e/pc.sh "$out/wb2"
wb2=$?
echo "suite=$suite types=$types t52=$t52 progress=$progress wb2=$wb2"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t52" -eq 0 ] && [ "$progress" -eq 0 ] && [ "$wb2" -eq 0 ]
