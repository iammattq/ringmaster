#!/bin/sh
# T74's checks in one PC job: the harness suite and the board typecheck; this tree's sample preview and main's
# (T74_MAIN, a commit; its api.ts taken from this tree so ?held works there too) through t74-check.mjs into <out>/t74
# (PASS/FAIL, 2x captures beside main's); the checks that look at the fold (t57, t52, progress) into <out>/<name>; and
# the preview into <out>/preview.
#   T74_MAIN=<commit> HEAVY_ENV=T74_MAIN ringmaster heavy t74 --kind capture --on pc --out <out> sh board/e2e/t74.sh <out>
set -u
out=${1:-out/t74}
main=${T74_MAIN:?set T74_MAIN to the main commit}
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
echo "== t74-check"
node e2e/t74-check.mjs "$root/$out/t74" "$work/after" "$work/main/board/dist-sample"
t74=$?
echo "== t57-check (the fold)"
node e2e/t57-check.mjs "$root/$out/t57" "$work/after" "$work/main/board/dist-sample" >"$root/$out/t57.log" 2>&1
t57=$?
grep -v '^PASS' "$root/$out/t57.log" | head -20
echo "== t52-check (strips, the fold open)"
node e2e/t52-check.mjs "$root/$out/t52" "$work/after" "$work/main/board/dist-sample" >"$root/$out/t52.log" 2>&1
t52=$?
grep -v '^PASS' "$root/$out/t52.log" | head -20
# a failure here: does main's own t52-check fail the same way? (only what isn't a PASS)
if [ "$t52" -ne 0 ]; then
  echo "== t52-check on main (for comparison)"
  node e2e/t52-check.mjs "$root/$out/t52-main" "$work/main/board/dist-sample" "$work/main/board/dist-sample" 2>&1 | grep '^FAIL' | head -20
fi
echo "== progress-check"
node e2e/progress-check.mjs "$root/$out/progress" >"$root/$out/progress.log" 2>&1
progress=$?
grep -v '^PASS' "$root/$out/progress.log" | head -20
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "suite=$suite types=$types t74=$t74 t57=$t57 t52=$t52 progress=$progress"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t74" -eq 0 ] && [ "$t57" -eq 0 ] && [ "$t52" -eq 0 ] && [ "$progress" -eq 0 ]
