#!/bin/sh
# T407's captures (the Claude / Gemini pick on New task, a Gemini card on Queued and in its ticket; 1440 and 390, dark
# and light), before and after, in one PC job:
#   HEAVY_ENV=T407_BEFORE T407_BEFORE=<a commit of main the PC has> \
#     ringmaster heavy t407 --kind capture --on pc --out <out> sh board/e2e/t407-pc.sh <out>
# Builds this tree's page and main's (T407_BEFORE, unpacked into a scratch folder); for each, starts that tree's fixture
# server on its build with the sample state, its Queued card T8 asking for Gemini (FIXTURE_STATE), and runs this tree's
# t407-capture.mjs into <out>/captures (before.txt, after.txt), the same script both times. Main's build ignores the
# card's agent and has no pick.
set -u
out=${1:?usage: t407-pc.sh <out>}
before=${T407_BEFORE:?T407_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t407-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
node -e 'const fs=require("fs"),[a,o]=process.argv.slice(1),s=JSON.parse(fs.readFileSync(a,"utf8"));s.next=s.next.map(x=>x.id==="T8"?{...x,agent:"agy"}:x);fs.writeFileSync(o,JSON.stringify(s))' \
  "$root/board/e2e/fixture/state.json" "$state" || exit 1
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t407-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t407-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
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
node e2e/t407-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t407-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t407-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
