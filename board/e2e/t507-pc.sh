#!/bin/sh
# T507's captures and checks (a Brainstorm's Start a job menu, a Fable review running while Respond still works, a review
# back with its cost, one stopped at its cap, the $10 refusal and Raise; 1440 and 390, dark and light), before (main)
# and after, in one PC job:
#   HEAVY_ENV=T507_BEFORE T507_BEFORE=<a commit of main, or a tar of its board and core> \
#     ringmaster heavy t507 --kind capture --on pc --out <out> sh board/e2e/t507-pc.sh <out>
# Builds this tree's page and main's; for each, starts that tree's fixture server on its build with the sample state
# plus e2e/t507-questions.json's Brainstorms (FIXTURE_STATE), and runs this tree's t507-capture.mjs into <out>/captures
# (before.txt, after.txt), the same script both times. Main ignores `reviews` and `jobs` and has no Start a job.
set -u
out=${1:?usage: t507-pc.sh <out>}
before=${T507_BEFORE:?T507_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t507-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
node -e 'const fs=require("fs"),[a,b,o]=process.argv.slice(1),r=f=>JSON.parse(fs.readFileSync(f,"utf8")),s=r(a);s.questions=r(b).questions;s.watch={...s.watch,runs:[]};fs.writeFileSync(o,JSON.stringify(s))' \
  "$root/board/e2e/fixture/state.json" "$root/board/e2e/t507-questions.json" "$state" || exit 1
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
case "$before" in /*) ;; *) [ -f "$root/$before" ] && before="$root/$before" ;; esac
if [ -f "$before" ]; then tar -xf "$before" -C "$main"; else git -C "$root" archive "$before" | tar -x -C "$main"; fi || { echo "t507-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t507-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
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
serve "$main"
node e2e/t507-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t507-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t507-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
