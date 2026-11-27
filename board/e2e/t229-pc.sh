#!/bin/sh
# T229's captures (a recording on an idea: 1440 and 402, light and dark), before (main: the image only) and after,
# in one PC job:
#   HEAVY_ENV=T229_BEFORE T229_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t229 --kind capture --on pc --out <out> sh board/e2e/t229-pc.sh <out>
# Builds this tree's page and main's (T229_BEFORE, unpacked into a scratch folder); for each, starts that tree's fixture
# server on its build and runs this tree's t229-capture.mjs into <out>/captures (before.txt, after.txt). First the whole
# harness suite (vitest) into <out>/suite.txt and the board typecheck into <out>/types.txt.
set -u
out=${1:?usage: t229-pc.sh <out>}
before=${T229_BEFORE:?T229_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
(cd "$root" && pnpm install --frozen-lockfile --silent && pnpm vitest run --maxWorkers=4) >"$out/suite.txt" 2>&1; suite=$?
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
pnpm build >"$out/build.log" 2>&1 || { echo "t229-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t229-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t229-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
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
node e2e/t229-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t229-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
tail -6 "$out/suite.txt"
echo "t229-pc: suite $suite, types $types, before $b, after $a"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$b" -eq 0 ] && [ "$a" -eq 0 ]
