#!/bin/sh
# T75's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t75 --kind capture --on pc --out <out> sh board/e2e/t75-pc.sh <out>
# 1. the harness's whole suite (vitest) into <out>/suite.txt;
# 2. pc.sh (interact, whose new-version check now reads the bell, plus the captures and checks) into <out>/pc;
# 3. t62-check.mjs (its notices read from the bell's cards now) on the fixture server into <out>/t62;
# 4. on the sample build: t75-check.mjs into <out>/t75, t59-check.mjs (the bell) into <out>/t59, sample-check.mjs into
#    <out>/board-sample;
# 5. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed. T75_QUICK=1: only the suite, t75-check, t71-check (into
# <out>/t71) and the preview.
set -u
out=${1:?usage: t75-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm vitest run --maxWorkers=4 >"$out/suite.txt" 2>&1; suite=$?

cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
if [ -n "${T75_QUICK:-}" ]; then
  pnpm run build:sample >/dev/null || exit 1
  node e2e/t75-check.mjs "$out/t75" >"$out/t75.txt" 2>&1; t75=$?
  node e2e/t71-check.mjs "$out/t71" >"$out/t71.txt" 2>&1; t71=$?
  pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
  rm -rf "$out/preview"; if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi
  echo "t75-pc (quick): suite $suite, t75 $t75, t71 $t71, preview $preview"
  grep -hE '^FAIL|FAIL ' "$out/t75.txt" "$out/t71.txt"; tail -6 "$out/suite.txt"
  [ "$suite" -eq 0 ] && [ "$t75" -eq 0 ] && [ "$t71" -eq 0 ] && [ "$preview" -eq 0 ]; exit
fi
sh e2e/pc.sh "$out/pc" >"$out/pc.txt" 2>&1; pc=$?

pnpm build >/dev/null || exit 1
log=$(mktemp)
node e2e/fixture-server.mjs >"$log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null; rm -f "$log"' EXIT
port= i=0
while [ -z "$port" ] && [ "$i" -lt 100 ]; do
  port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
  [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
done
if [ -n "$port" ]; then node e2e/t62-check.mjs "http://localhost:$port/" "$out/t62" >"$out/t62.txt" 2>&1; t62=$?; else echo "fixture server didn't start" >"$out/t62.txt"; t62=1; fi
kill "$server" 2>/dev/null

pnpm run build:sample >/dev/null || exit 1
node e2e/t75-check.mjs "$out/t75" >"$out/t75.txt" 2>&1; t75=$?
node e2e/t59-check.mjs "$out/t59" >"$out/t59.txt" 2>&1; t59=$?
node e2e/sample-check.mjs "$out/board-sample" >"$out/board-sample.txt" 2>&1; sample=$?
pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$out/preview"; fi

echo "t75-pc: suite $suite, pc.sh $pc, t62 $t62, t75 $t75, t59 $t59, board sample $sample, preview $preview"
grep -hE '^FAIL|FAIL ' "$out/pc.txt" "$out/t62.txt" "$out/t75.txt" "$out/t59.txt" "$out/board-sample.txt"
tail -6 "$out/suite.txt"
[ "$suite" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$t62" -eq 0 ] && [ "$t75" -eq 0 ] && [ "$t59" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$preview" -eq 0 ]
