#!/bin/sh
# T173's checks and captures (the board on a bad connection), in one job on the PC:
#   ringmaster heavy t173 --kind capture --on pc --out <out> sh board/e2e/t173-pc.sh <out> <main commit>
# 1. this tree's page built and served by the fixture server; t173-check.mjs (402 and 1440 at once, each cut 130 s)
#    into <out>/after, its lines in <out>/after.txt;
# 2. main's page (git archive <main commit>, built) served by this tree's fixture server, the same check with --before
#    into <out>/before (the before captures: reported, not counted);
# 3. the board typecheck into <out>/types.txt; the suite (suite.sh) into <out>/suite.txt.
# Each step runs regardless; exits non-zero if a counted step failed. T173_CUT_MS shortens the cuts for a dry run.
set -u
out=${1:?usage: t173-pc.sh <out> <main commit>}
base=${2:?usage: t173-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t173-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }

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

after=0 built=0 types=0 suite=0
serve
node e2e/t173-check.mjs "http://localhost:$port/" "$out/after" >"$out/after.txt" 2>&1; after=$?
stop
echo "after:"; cat "$out/after.txt"

# main's page, the same steps: today's failure
git -C "$root" archive "$base" board core | tar -x -C "$tmp"
( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/main-build.log" 2>&1 ); built=$?
if [ "$built" -eq 0 ]; then
  export FIXTURE_DIST="$tmp/board/dist"
  serve
  node e2e/t173-check.mjs "http://localhost:$port/" "$out/before" --before >"$out/before.txt" 2>&1
  stop
  unset FIXTURE_DIST
  echo "before (main, not counted):"; cat "$out/before.txt"
else
  echo "t173-pc: main's build failed"; tail -20 "$out/main-build.log"
fi

pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
sh "$root/board/e2e/suite.sh" "$out"; suite=$?
tail -6 "$out/suite.txt"
echo "t173-pc: after $after, main built $built, types $types, suite $suite"
[ "$after" -eq 0 ] && [ "$types" -eq 0 ] && [ "$suite" -eq 0 ]
