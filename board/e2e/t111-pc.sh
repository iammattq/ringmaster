#!/bin/sh
# T111's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t111 --kind capture --on pc --out <out> sh board/e2e/t111-pc.sh <out>
# The harness suite into <out>/suite.txt; the board typecheck; on the sample build t111-check.mjs into <out>/t111 and
# sample-check.mjs into <out>/sample; the sample build into <out>/preview (for ringmaster-previews/t111). Exits non-zero if any failed.
set -u
out=${1:?usage: t111-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm vitest run --maxWorkers=4 >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm run build:sample >/dev/null || exit 1
node e2e/t111-check.mjs "$out/t111" >"$out/t111.txt" 2>&1; t111=$?
node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
rm -rf "$out/preview" && mkdir -p "$out/preview" && cp -r dist-sample/. "$out/preview/"
echo "t111-pc: suite $suite, types $types, t111 $t111, sample $sample"
grep -hE '^FAIL|FAIL ' "$out/t111.txt" "$out/sample.txt"; tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t111" -eq 0 ] && [ "$sample" -eq 0 ]
