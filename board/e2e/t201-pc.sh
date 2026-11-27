#!/bin/sh
# T201's captures (the word mark beside the ring, the theme's colours; 1440 light and dark, 402 dark and light), before
# and after, in one PC job; with T201_SUITE=1 the harness suite too (suite.sh, into <out>/suite.txt):
#   HEAVY_ENV="T201_BEFORE T201_SUITE" T201_BEFORE=$(git rev-parse main) T201_SUITE=1 \
#     ringmaster heavy t201 --kind capture --on pc --out <out> sh board/e2e/t201-pc.sh <out>
# Builds this tree's page and main's (T201_BEFORE, unpacked into a scratch folder); for each, starts that tree's fixture
# server on its build and runs this tree's t201-capture.mjs into <out>/captures (before.txt, after.txt).
set -u
out=${1:?usage: t201-pc.sh <out>}
before=${T201_BEFORE:?T201_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t201-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t201-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t201-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
# serve <tree>: that tree's fixture server on its own build, a free port; its PID in $server, its port in $port
serve() {
  : >"$log"
  FIXTURE_DIST="$1/board/dist" node "$1/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
  server=$!
  port=
  i=0
  while [ -z "$port" ] && [ "$i" -lt 100 ]; do
    port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
    [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
  done
  [ -n "$port" ] || { echo "fixture server didn't start:"; cat "$log"; exit 1; }
}
serve "$main"
node e2e/t201-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t201-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
suite=0
if [ "${T201_SUITE:-}" = 1 ]; then sh "$root/board/e2e/suite.sh" "$out"; suite=$?; tail -6 "$out/suite.txt"; fi
echo "t201-pc: before $b, after $a, suite $suite"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ] && [ "$suite" -eq 0 ]
