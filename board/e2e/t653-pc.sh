#!/bin/sh
# T653's before and after (t653-capture.mjs) in one PC job (t647-pc.sh's shape):
#   HEAVY_ENV=T653_BEFORE T653_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t653 --kind capture --on pc --out <out> sh board/e2e/t653-pc.sh <out>
# Builds this tree's page and main's (T653_BEFORE, unpacked into a scratch folder); serves each with this tree's fixture
# server on the ideas fixture, the clock pinned to the fixture's, and runs this tree's t653-capture.mjs into <out>, the
# same script both times.
set -u
out=${1:?usage: t653-pc.sh <out>}
before=${T653_BEFORE:?T653_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t653-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t653-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t653-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).recordedAt)' "$root/board/e2e/fixture/ideas.json" >"$log" || exit 1
now=$(cat "$log")
serve() {
  : >"$log"
  FIXTURE_NOW="$now" FIXTURE_STATE="$root/board/e2e/fixture/ideas.json" FIXTURE_DIST="$1/board/dist" node "$root/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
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
node e2e/t653-capture.mjs "http://localhost:$port/" "$out" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t653-capture.mjs "http://localhost:$port/" "$out" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t653-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
