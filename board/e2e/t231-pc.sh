#!/bin/sh
# T231's traces and captures (paging the phone's columns never moves the page: 402 touch, light, a long Queued beside a
# short Ideas from t231-state.mjs), before and after, in one PC job; with T231_SUITE=1 the harness suite and the board
# typecheck too:
#   HEAVY_ENV="T231_BEFORE T231_SUITE" T231_BEFORE=$(git rev-parse main) T231_SUITE=1 \
#     ringmaster heavy t231 --kind capture --on pc --out <out> sh board/e2e/t231-pc.sh <out>
# Builds this tree's page and main's (T231_BEFORE, unpacked into a scratch folder); for each, starts that tree's fixture
# server on its build (with t231-state.mjs's state) and runs this tree's t231-capture.mjs into <out>/captures (before.txt, after.txt), the
# same script both times.
set -u
out=${1:?usage: t231-pc.sh <out>}
before=${T231_BEFORE:?T231_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t231-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp)
node e2e/t231-state.mjs "$state" || exit 1
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t231-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t231-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
# serve <tree>: that tree's fixture server on its own build, a free port; its PID in $server, its port in $port
serve() {
  : >"$log"
  FIXTURE_STATE="$state" FIXTURE_PULSE_MS=0 FIXTURE_DIST="$1/board/dist" node "$1/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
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
node e2e/t231-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t231-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
suite=0 types=0
if [ "${T231_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?; tail -6 "$out/suite.txt"
fi
echo "t231-pc: before $b, after $a, types $types, suite $suite"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ] && [ "$types" -eq 0 ] && [ "$suite" -eq 0 ]
