#!/bin/sh
# T73's checks in one PC job: the harness suite and the board typecheck; the sample preview through t73-check.mjs into
# <out>/t73 (PASS/FAIL, 2x captures); pair-check (the look/decide pairing, T36/T46, unchanged) into <out>/pair; and the
# preview into <out>/preview (open it with ?origin).
#   ringmaster heavy t73 --kind capture --on pc --out <out> sh board/e2e/t73.sh <out>
set -u
out=${1:-out/t73}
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
npx vite build >/dev/null || exit 1  # pair-check serves ../dist
echo "== t73-check"
node e2e/t73-check.mjs "$root/$out/t73" "$root/board/dist-sample"
t73=$?
echo "== pair-check (the pairing, unchanged)"
pair=0
for mode in dark light; do
  MODE=$mode node e2e/pair-check.mjs "$root/$out/pair-$mode" >"$root/$out/pair-$mode.log" 2>&1 || pair=1
  grep -v '^PASS' "$root/$out/pair-$mode.log" | head -20
done
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "suite=$suite types=$types t73=$t73 pair=$pair"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t73" -eq 0 ] && [ "$pair" -eq 0 ]
