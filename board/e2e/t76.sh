#!/bin/sh
# T76's checks in one PC job: the harness suite and the board typecheck; the sample preview through t76-check.mjs into
# <out>/t76 (PASS/FAIL, captures, the burst and orbit frames); sample-check (the switcher and the phone's bar) into
# <out>/sample; and the preview into <out>/preview.
#   ringmaster heavy t76 --kind capture --on pc --out <out> sh board/e2e/t76.sh <out>
set -u
out=${1:-out/t76}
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
echo "== t76-check"
node e2e/t76-check.mjs "$root/$out/t76" "$root/board/dist-sample"
t76=$?
echo "== sample-check"
node e2e/sample-check.mjs "$root/$out/sample" >"$root/$out/sample.log" 2>&1
sample=$?
grep -v '^PASS' "$root/$out/sample.log" | head -30
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "suite=$suite types=$types t76=$t76 sample=$sample"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t76" -eq 0 ] && [ "$sample" -eq 0 ]
