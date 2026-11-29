#!/bin/sh
# T57's checks in one PC job: the harness suite and the board typecheck; this tree's sample preview and main's
# (T57_MAIN, a commit) through t57-check.mjs into <out>/t57 (PASS/FAIL, contrast, captures beside main's); every other
# check that looks at started cards (t52, t44, progress, sample) into <out>/<name>; the board's interaction checks
# (pc.sh) into <out>/wb2; and the preview into <out>/preview.
#   T57_MAIN=<commit> HEAVY_ENV=T57_MAIN ringmaster heavy t57 --kind capture --on pc --out <out> sh board/e2e/t57.sh <out>
set -u
out=${1:-out/t57}
main=${T57_MAIN:?set T57_MAIN to the main commit}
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
echo "== t57-check"
node e2e/t57-check.mjs "$root/$out/t57" "$work/after" "$work/main/board/dist-sample"
t57=$?
echo "== t52-check (strips, the fold open)"
node e2e/t52-check.mjs "$root/$out/t52" "$work/after" "$work/main/board/dist-sample"
t52=$?
echo "== t44-check (Queued's order, versions)"
node e2e/t44-check.mjs "$root/$out/t44" "$work/after" "$work/main/board/dist-sample"
t44=$?
echo "== progress-check (T33, the fold open)"
node e2e/progress-check.mjs "$root/$out/progress"
progress=$?
echo "== sample-check"
node e2e/sample-check.mjs "$root/$out/sample"
sample=$?
# a failure here: does main's own sample-check fail the same way? (only what isn't a PASS)
if [ "$sample" -ne 0 ]; then
  echo "== sample-check on main (for comparison)"
  (cd "$work/main/board" && node e2e/sample-check.mjs "$root/$out/sample-main" 2>&1 | grep -v "^PASS" | head -20)
fi
rm -rf "$root/$out/preview" && mkdir -p "$root/$out/preview" && cp -r dist-sample/. "$root/$out/preview/"
echo "== pc.sh (interactions)"
sh e2e/pc.sh "$out/wb2"
wb2=$?
echo "suite=$suite types=$types t57=$t57 t52=$t52 t44=$t44 progress=$progress sample=$sample wb2=$wb2"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t57" -eq 0 ] && [ "$t52" -eq 0 ] && [ "$t44" -eq 0 ] && [ "$progress" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$wb2" -eq 0 ]
