#!/bin/sh
# T110's checks in one PC job: the harness suite, the board typecheck, and the gap check on the sample build.
#   ringmaster heavy t110 --kind capture --on pc --out <out> sh board/e2e/t110.sh <out>
set -u
out=${1:-out/t110}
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
echo "== t110-check"
node e2e/t110-check.mjs "$root/$out/t110" dist-sample
t110=$?
echo "suite=$suite types=$types t110=$t110"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t110" -eq 0 ]
