#!/bin/sh
# T112's checks in one PC job (browsers never run on the laptop):
#   ringmaster heavy t112 --kind capture --on pc --out <out> sh board/e2e/t112.sh <out>
# 1. the harness's whole suite into <out>/suite.log; the board's typecheck;
# 2. t112-check.mjs on this branch's sample build into <out>/t112 (the header's slide, its captures and frames);
# 3. the checks this change touched: sample-check.mjs (the phone's workers section) into <out>/sample, and pc.sh
#    (interact and the captures) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# T112_ONLY=1: the typecheck, the build and t112-check alone. Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t112.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
suite=0 sample=0 pc=0 preview=0
if [ -z "${T112_ONLY:-}" ]; then
  echo "== harness suite"
  pnpm exec vitest run --maxWorkers=4 >"$out/suite.log" 2>&1; suite=$?
  tail -n 6 "$out/suite.log"
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
echo "== board typecheck"
pnpm exec tsc --noEmit -p .; types=$?
pnpm build:sample >/dev/null || exit 1
echo "== t112-check"
node e2e/t112-check.mjs "$out/t112" dist-sample; t112=$?
if [ -z "${T112_ONLY:-}" ]; then
  echo "== sample-check"
  node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
  grep -E '^FAIL' "$out/sample.txt"; tail -n 1 "$out/sample.txt"
  echo "== pc.sh"
  sh e2e/pc.sh "$out/pc" >"$out/pc.txt" 2>&1; pc=$?
  grep -E '^FAIL' "$out/pc.txt"
  pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
  rm -rf "$out/preview"
  [ "$preview" -eq 0 ] && cp -r dist-preview "$out/preview"
fi
echo "t112: suite=$suite types=$types t112=$t112 sample=$sample pc=$pc preview=$preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$t112" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
