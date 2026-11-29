#!/bin/sh
# HF6's checks in one PC job: the harness suite, the board typecheck and build, and hf6-check.mjs (a permission item
# at 1440 and 402, PASS/FAIL and captures) into <out>, and the sample preview (its ?permission shows the item) into
# <out>/preview.
#   ringmaster heavy hf6 --kind capture --on pc --out <out> sh board/e2e/hf6.sh <out>
set -u
out=${1:-out/hf6}
root=$(cd "$(dirname "$0")/../.." && pwd)
case $out in /*) ;; *) out=$root/$out ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== harness suite"
pnpm exec vitest run --maxWorkers=2 >"$out/suite.log" 2>&1
suite=$?
tail -n 8 "$out/suite.log"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== board typecheck and build"
pnpm build >/dev/null
build=$?
echo "== hf6-check"
node e2e/hf6-check.mjs "$out"
hf6=$?
echo "== sample preview"
pnpm build:sample >/dev/null
sample=$?
rm -rf "$out/preview" && mkdir -p "$out/preview" && cp -r dist-sample/. "$out/preview/"
echo "suite=$suite build=$build hf6=$hf6 sample=$sample"
[ "$suite" -eq 0 ] && [ "$build" -eq 0 ] && [ "$hf6" -eq 0 ] && [ "$sample" -eq 0 ]
