#!/bin/sh
# T62's checks, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t62 --kind capture --on pc --out <out> sh board/e2e/t62-pc.sh <out> <main commit>
# 1. the harness's whole suite (vitest) into <out>/suite.log;
# 2. t62-check.mjs at 402 px on this branch's build into <out>/t62, then on main's (built from <main commit> by git
#    archive, served by this branch's fixture server) into <out>/t62-main: main is expected to fail (the blank page
#    reproduced), so its result is reported, not counted;
# 3. pc.sh (interact + captures + the other checks) into <out>/pc, and the sample checks into <out>/sample and <out>/progress;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any counted step failed. T62_ONLY=1: steps 2 (this branch only) and 4.
set -u
out=${1:?usage: t62-pc.sh <out> <main commit>}
base=${2:?usage: t62-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
suite=0
if [ -z "${T62_ONLY:-}" ]; then npx vitest run >"$root/$out/suite.log" 2>&1; suite=$?; tail -5 "$root/$out/suite.log"; fi

cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build >/dev/null || exit 1

log=$(mktemp)
tmp=$(mktemp -d)
server=
serve() {
  : >"$log"
  node e2e/fixture-server.mjs >"$log" 2>&1 &
  server=$!
  port=
  i=0
  while [ -z "$port" ] && [ "$i" -lt 100 ]; do
    port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
    [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
  done
  [ -n "$port" ] || { echo "fixture server didn't start:"; cat "$log"; exit 1; }
}
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -f "$log"; rm -rf "$tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

serve
node e2e/t62-check.mjs "http://localhost:$port/" "$root/$out/t62" >"$root/$out/t62.txt" 2>&1; t62=$?; cat "$root/$out/t62.txt"
stop

built=0 pc=0 sample=0 progress=0
if [ -z "${T62_ONLY:-}" ]; then
# main's build, the same check: the blank page before this branch
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$root/$out/main-build.log" 2>&1 ); built=$?
if [ "$built" -eq 0 ]; then
  export FIXTURE_DIST="$tmp/board/dist"
  serve
  node e2e/t62-check.mjs "http://localhost:$port/" "$root/$out/t62-main" >"$root/$out/t62-main.txt" 2>&1
  echo "main (expected to fail):"; cat "$root/$out/t62-main.txt"
  stop
  unset FIXTURE_DIST
fi

sh e2e/pc.sh "$out/pc"; pc=$?
pnpm run build:sample >/dev/null && node e2e/sample-check.mjs "$root/$out/sample"; sample=$?
node e2e/progress-check.mjs "$root/$out/progress"; progress=$?
fi

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t62-pc: suite $suite, t62 $t62, main built $built, pc.sh $pc, sample $sample, progress $progress, preview $preview"
[ "$suite" -eq 0 ] && [ "$t62" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$progress" -eq 0 ] && [ "$preview" -eq 0 ]
