#!/bin/sh
# T93's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t93 --kind capture --on pc --out <out> sh board/e2e/t93-pc.sh <out> [main commit]
# 1. the harness's whole suite (vitest) into <out>/suite.log, and the board typecheck;
# 2. pc.sh (interact, captures, empty, pair and context checks) into <out>/pc, the sample checks into <out>/sample,
#    restart-check into <out>/restart;
# 3. t93-check.mjs on this branch's sample build into <out>/t93 (counted), and, given a main commit, on main's
#    (git archive, built the same way) into <out>/t93-main: the before captures, reported, not counted;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any counted step failed. T93_ONLY=1: steps 3 and 4 only.
set -u
out=${1:?usage: t93-pc.sh <out> [main commit]}
base=${2:-}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
suite=0 pc=0 sample=0 types=0 restart=0 t87=0
if [ -z "${T93_ONLY:-}" ]; then
  pnpm exec vitest run >"$root/$out/suite.log" 2>&1; suite=$?; tail -n 6 "$root/$out/suite.log"
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p .; types=$?
if [ -z "${T93_ONLY:-}" ]; then
  sh e2e/pc.sh "$out/pc"; pc=$?
fi
pnpm build:sample >/dev/null || exit 1
if [ -z "${T93_ONLY:-}" ]; then
  node e2e/sample-check.mjs "$root/$out/sample"; sample=$?
  # the phone's restart confirmation is a sheet now (T93)
  node e2e/restart-check.mjs "$root/$out/restart"; restart=$?
  # T87's every-dialog-fits check: at 402 its dialogs are sheets now
  node e2e/t87-check.mjs "$root/$out/t87" >"$root/$out/t87.txt" 2>&1; t87=$?; grep -E '^FAIL|t87-check:' "$root/$out/t87.txt"
fi
t93=0
if [ -f e2e/t93-check.mjs ]; then
  node e2e/t93-check.mjs "$root/$out/t93" dist-sample; t93=$?
  if [ -n "$base" ]; then
    tmp=$(mktemp -d)
    git -C "$root" archive "$base" board core | tar -x -C "$tmp"
    if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build:sample >"$root/$out/main-build.log" 2>&1 ); then
      node e2e/t93-check.mjs "$root/$out/t93-main" "$tmp/board/dist-sample" before >"$root/$out/t93-main.txt" 2>&1
      echo "main (before; not counted):"; tail -n 4 "$root/$out/t93-main.txt"
    else echo "main didn't build: $out/main-build.log"; fi
    rm -rf "$tmp"
  fi
fi
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
[ "$preview" -eq 0 ] && cp -r dist-preview "$root/$out/preview"
echo "t93-pc: suite $suite, types $types, pc.sh $pc, sample $sample, restart $restart, t87 $t87, t93 $t93, preview $preview"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$restart" -eq 0 ] && [ "$t87" -eq 0 ] && [ "$t93" -eq 0 ] && [ "$preview" -eq 0 ]
