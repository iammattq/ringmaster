#!/bin/sh
# T644's before and after (t644-capture.mjs) in one PC job (t633-pc.sh's shape, no extra state):
#   HEAVY_ENV=T644_BEFORE T644_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t644 --kind capture --on pc --out <out> sh board/e2e/t644-pc.sh <out>
# Builds this tree's page and main's (T644_BEFORE, unpacked into a scratch folder); serves each with that tree's fixture
# server on the ideas fixture (fixture/ideas.json: Q712 opens by itself, 7 messages and a Cards row in Where it is), and
# runs this tree's t644-capture.mjs into <out>, the same script both times, the clock pinned to the fixture's.
set -u
out=${1:?usage: t644-pc.sh <out>}
before=${T644_BEFORE:?T644_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t644-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t644-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t644-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
now=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).recordedAt)' "$root/board/e2e/fixture/ideas.json")
serve() {
  : >"$log"
  FIXTURE_NOW="$now" FIXTURE_STATE="$root/board/e2e/fixture/ideas.json" FIXTURE_DIST="$1/board/dist" node "$1/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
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
node e2e/t644-capture.mjs "http://localhost:$port/" "$out" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t644-capture.mjs "http://localhost:$port/" "$out" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t644-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
