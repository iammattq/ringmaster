#!/bin/sh
# T58's checks in one PC job: the harness suite, the board typecheck, t58-check.mjs (this tree's sample preview beside
# main's, T58_MAIN a commit) into <out>/t58, and the preview into <out>/preview.
#   T58_MAIN=<commit> HEAVY_ENV=T58_MAIN ringmaster heavy t58 --kind capture --on pc --out <out> sh board/e2e/t58.sh <out>
set -u
out=${1:-out/t58}
main=${T58_MAIN:?set T58_MAIN to the main commit}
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
pnpm exec tsc --noEmit -p . >"$root/$out/typecheck.log" 2>&1
types=$?
cat "$root/$out/typecheck.log"
pnpm build:sample >/dev/null || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -r dist-sample "$work/after"
mkdir "$work/main"
git -C "$root" archive "$main" board core | tar -x -C "$work/main" || exit 1
ln -s "$root/board/node_modules" "$work/main/board/node_modules"
(cd "$work/main/board" && pnpm build:sample >/dev/null) || exit 1
echo "== t58-check"
node e2e/t58-check.mjs "$root/$out/t58" "$work/after" "$work/main/board/dist-sample"
t58=$?
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "== sample-check (sample.sh)"
sh e2e/sample.sh "$out/sample" >"$root/$out/sample-check.log" 2>&1
sample=$?
grep -c PASS "$root/$out/sample-check.log"; grep FAIL "$root/$out/sample-check.log"
echo "suite=$suite types=$types t58=$t58 sample=$sample"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t58" -eq 0 ] && [ "$sample" -eq 0 ]
