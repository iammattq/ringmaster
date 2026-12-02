#!/bin/sh
# T403's captures and checks (the Studies list holds only the board's project's studies; 1440 and 390, dark and light),
# before and after, in one PC job:
#   HEAVY_ENV=T403_BEFORE T403_BEFORE=<a commit of main the PC has> \
#     ringmaster heavy t403 --kind capture --on pc --out <out> sh board/e2e/t403-pc.sh <out>
# Builds this tree's page and main's (T403_BEFORE, unpacked into a scratch folder). For each, e2e/t403-fixture.mjs makes
# the studies with that tree's own core/previews.mjs from one made-up previews folder and three made-up projects (main:
# every project's; this tree: the backfill, then sample-app's only), that tree's fixture server serves them on its build
# in the sample state (FIXTURE_STATE), and this tree's t403-capture.mjs runs into <out>/captures (before.txt,
# after.txt), the same script both times.
set -u
out=${1:?usage: t403-pc.sh <out>}
before=${T403_BEFORE:?T403_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t403-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t403-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t403-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
# stateof <tree> <tag>: the sample state with <tree>'s studies (kept as <out>/studies-<tag>.json) in $state
stateof() {
  node e2e/t403-fixture.mjs "$1" "$out/studies-$2.json" "$2" || exit 1
  node -e 'const fs=require("fs"),[a,c,o]=process.argv.slice(1),r=f=>JSON.parse(fs.readFileSync(f,"utf8")),s=r(a);const t=r(c);s.studies=t.studies;s.studiesArchived=t.studiesArchived;s.watch={...s.watch,runs:[]};fs.writeFileSync(o,JSON.stringify(s))' \
    "$root/board/e2e/fixture/state.json" "$out/studies-$2.json" "$state" || exit 1
}
# serve <tree>: that tree's fixture server on its own build, a free port; its PID in $server, its port in $port
serve() {
  : >"$log"
  FIXTURE_STATE="$state" FIXTURE_DIST="$1/board/dist" node "$1/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
  server=$!
  port=
  i=0
  while [ -z "$port" ] && [ "$i" -lt 100 ]; do
    port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
    [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
  done
  [ -n "$port" ] || { echo "fixture server didn't start:"; cat "$log"; exit 1; }
}
stateof "$main" before
serve "$main"
node e2e/t403-capture.mjs "http://localhost:$port/" "$out/captures" before "$out/studies-before.json" >"$out/before.txt" 2>&1; b=$?
stop
stateof "$root" after
serve "$root"
node e2e/t403-capture.mjs "http://localhost:$port/" "$out/captures" after "$out/studies-after.json" >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t403-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
