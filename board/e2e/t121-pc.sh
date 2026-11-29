#!/bin/sh
# T121's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t121 --kind capture --on pc --out <out> sh board/e2e/t121-pc.sh <out>
# The harness suite into <out>/suite.txt; the board typecheck; on the sample build (with ?slots) t121-check.mjs into
# <out>/t121, the held-slots captures; the sample build into <out>/preview. Exits non-zero if any failed.
set -u
out=${1:?usage: t121-pc.sh <out>}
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
node e2e/t121-check.mjs "$out/t121" >"$out/t121.txt" 2>&1; t121=$?
rm -rf "$out/preview" && mkdir -p "$out/preview" && cp -r dist-sample/. "$out/preview/"
echo "t121-pc: suite $suite, types $types, t121 $t121"
grep -hE '^FAIL|FAIL ' "$out/t121.txt"; tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t121" -eq 0 ]
